export interface SchedulerHooks<S, R> {
  runOne(slot: number, scenario: S): Promise<R>
  onSlotLost?(slot: number, error: unknown): void
}

export interface SchedulerOutcome<S, R> {
  results: { scenario: S; slot: number; result: R }[]
  unrun: S[]
  lostSlots: number[]
}

export function orderByDuration<S>(scenarios: S[], durationOf: (scenario: S) => number | undefined): S[] {
  const known = scenarios.flatMap((scenario, index) => {
    const duration = durationOf(scenario)
    return duration === undefined ? [] : [{ scenario, duration, index }]
  })
  const unknown = scenarios.filter((scenario) => durationOf(scenario) === undefined)
  known.sort((a, b) => b.duration - a.duration || a.index - b.index)
  return [...known.map((k) => k.scenario), ...unknown]
}

export async function runScheduled<S, R>(scenarios: S[], slots: number[], hooks: SchedulerHooks<S, R>): Promise<SchedulerOutcome<S, R>> {
  const pending = [...scenarios]
  const results: SchedulerOutcome<S, R>['results'] = []
  const lostSlots: number[] = []

  async function work(slot: number): Promise<void> {
    for (let scenario = pending.shift(); scenario !== undefined; scenario = pending.shift()) {
      try {
        results.push({ scenario, slot, result: await hooks.runOne(slot, scenario) })
      } catch (error) {
        pending.unshift(scenario)
        lostSlots.push(slot)
        hooks.onSlotLost?.(slot, error)
        return
      }
    }
  }

  await Promise.all(slots.map(work))
  return { results, unrun: pending, lostSlots }
}
