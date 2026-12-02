import { readyDevices } from '../android/adb.js'
import type { ResolvedE2EConfig } from '../config/types.js'
import { runTries } from './attempts.js'
import { scenarioKey, type PlannedScenario } from './plan.js'
import { runScenario, SlotLostError } from './runner.js'
import { createRun, finishRun, latestFull, type RunKind, type RunScenario } from './runs.js'
import { orderByDuration, runScheduled } from './scheduler.js'
import { chooseDevices, pinnedDevices, slotSpec } from './slot.js'
import { bootEmulators, buildImages, createRuntime, setupSlot, teardownSlot, type SlotRuntime } from './slot-runtime.js'

export interface RunRequest {
  config: ResolvedE2EConfig
  kind: RunKind
  scenarios: PlannedScenario[]
  slots: number
  startAvd?: string
  attemptOf?: (scenario: PlannedScenario) => number
}

function previousDurations(config: ResolvedE2EConfig): Map<string, number> {
  const full = latestFull(config.reportsDir, config.formFactorName, config.defaultFormFactor)
  return new Map((full?.scenarios ?? []).map((s) => [scenarioKey(s), s.durationMs]))
}

async function setupAll(
  runtimes: SlotRuntime[],
  config: ResolvedE2EConfig,
  startAvd: string | undefined,
  logsDir: string,
): Promise<SlotRuntime[]> {
  const booted = await bootEmulators(runtimes, { startAvd, logsDir })
  if (booted.length === 0) return []
  await buildImages(booted[0], config)
  const outcomes = await Promise.allSettled(booted.map((runtime) => setupSlot(runtime, config, { startAvd, logsDir })))
  const usable: SlotRuntime[] = []
  outcomes.forEach((outcome, i) => {
    if (outcome.status === 'fulfilled') usable.push(booted[i])
    else console.error(`✖ slot ${booted[i].spec.index} (${booted[i].spec.udid}) could not start: ${outcome.reason}`)
  })
  return usable
}

export async function executeRun(request: RunRequest): Promise<{ ok: boolean; run: RunScenario[]; runId: string }> {
  const { config } = request
  const startedAt = new Date()
  const run = createRun(config.reportsDir, request.kind, startedAt)
  const devices = chooseDevices(request.slots, readyDevicesFor(request), pinnedDevices(request.slots))
  const runtimes = devices.map((udid, index) => createRuntime(slotSpec(index, udid, config.stack), config))
  const keepEmulator = config.keepStack

  console.log(`\n▶ ${request.kind} run ${run.id}: ${request.scenarios.length} scenarios on ${runtimes.length} slot(s)`)
  try {
    const usable = await setupAll(runtimes, config, request.startAvd, run.logsDir)
    if (usable.length === 0) throw new Error('No slot could be started; see the messages above and the logs in ' + run.logsDir)
    const durations = previousDurations(config)
    const queue = orderByDuration(request.scenarios, (s) => durations.get(scenarioKey(s)))
    const bySlot = new Map(usable.map((runtime) => [runtime.spec.index, runtime.spec]))
    const outcome = await runScheduled(queue, [...bySlot.keys()], {
      async runOne(slot, scenario) {
        const spec = bySlot.get(slot)!
        console.log(`  [slot ${slot}] ▶ ${scenario.feature} › ${scenario.name}`)
        const result = await runTries(
          (attempt) =>
            runScenario(spec, scenario, {
              config,
              logsDir: run.logsDir,
              resultsDir: run.resultsDir,
              attempt,
              deviceAlive: (udid) => readyDevices().includes(udid),
            }),
          request.attemptOf?.(scenario) ?? 1,
          (failed, nextAttempt) => console.log(`  [slot ${slot}] ↻ ${failed.status}: ${scenario.name}; trying again (try ${nextAttempt})`),
          config.retries.triesPerScenario,
        )
        console.log(`  [slot ${slot}] ${result.status === 'passed' ? '✔' : result.status === 'flaky' ? '~' : '✖'} ${result.status}: ${scenario.name}`)
        return result
      },
      onSlotLost: (slot, error) =>
        console.error(`✖ slot ${slot} lost (${error instanceof SlotLostError ? error.message : error}); its scenario goes to another slot`),
    })

    const scenarios: RunScenario[] = outcome.results.map(({ scenario, result }) => ({
      ...result,
      uri: scenario.uri,
      line: scenario.line,
      feature: scenario.feature,
    }))
    finishRun(
      config.reportsDir,
      run,
      {
        id: run.id,
        kind: request.kind,
        formFactor: config.formFactorName,
        startedAt: startedAt.toISOString(),
        durationMs: Date.now() - startedAt.getTime(),
        slots: usable.length,
        scenarios,
      },
      config.defaultFormFactor,
    )
    const unrun = outcome.unrun.length
    if (unrun > 0) console.error(`✖ ${unrun} scenario(s) did not run because every slot was lost`)
    return { ok: unrun === 0 && scenarios.every((s) => s.status === 'passed' || s.status === 'flaky'), run: scenarios, runId: run.id }
  } finally {
    await Promise.all(runtimes.map((runtime) => teardownSlot(runtime, config, { startAvd: request.startAvd, logsDir: run.logsDir, keepEmulator })))
  }
}

function readyDevicesFor(request: RunRequest): string[] {
  const ready = readyDevices()
  if (!request.startAvd) return ready
  const wanted = Array.from({ length: request.slots }, (_, i) => `emulator-${5554 + 2 * i}`)
  return [...new Set([...ready, ...wanted])]
}
