import { failuresOf, type RunResults, type RunScenario } from './runs.js'

function lastRetry(scenario: RunScenario, retries: RunResults[]): RunScenario | undefined {
  for (const retry of retries) {
    const found = retry.scenarios.find((s) => s.uri === scenario.uri && s.name === scenario.name)
    if (found) return found
  }
  return undefined
}

function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  return minutes >= 1 ? `${minutes}m` : `${Math.round(ms / 1000)}s`
}

function describeFailure(index: number, failure: RunScenario, retries: RunResults[]): string[] {
  const label = failure.status === 'error' ? 'ERROR ' : 'FAILED'
  const lines = [` #${index} ${label} ${failure.feature} › ${failure.name}  (slot ${failure.slot})`]
  if (failure.failedStep) lines.push(`      step: "${failure.failedStep}"`)
  if (failure.error) lines.push(`      ${failure.error.split('\n')[0]}`)
  if (failure.screenshot) lines.push(`      screenshot: ${failure.screenshot}`)
  const retry = lastRetry(failure, retries)
  if (retry) {
    lines.push(`      last retry: ${retry.status}${retry.status === 'passed' ? '' : ` (${retry.error?.split('\n')[0] ?? 'no message'})`}`)
  }
  return lines
}

export function formatReport(full: RunResults, retries: RunResults[]): string {
  const count = (status: string) => full.scenarios.filter((s) => s.status === status).length
  const failures = failuresOf(full)
  const header =
    `${full.kind === 'full' ? 'Full run' : `Run ${full.id}`} ${full.startedAt.slice(0, 16).replace('T', ' ')}  ` +
    `${count('passed')}/${full.scenarios.length} passed, ${count('flaky')} flaky, ${count('failed')} failed, ${count('error')} error` +
    `   (${full.slots} slot${full.slots === 1 ? '' : 's'}, ${formatDuration(full.durationMs)})`
  if (failures.length === 0) return header
  return [header, ...failures.flatMap((failure, i) => describeFailure(i + 1, failure, retries))].join('\n')
}

export function selectFailures(failures: RunScenario[], target: string): RunScenario[] {
  if (failures.length === 0) throw new Error('The run has no failures to retry')
  if (/^\d+$/.test(target)) {
    const index = Number(target)
    if (index < 1 || index > failures.length) throw new Error(`No failure #${index}; the run has ${failures.length}`)
    return [failures[index - 1]]
  }
  const exact = failures.filter((f) => f.name === target)
  if (exact.length > 0) return exact
  const needle = target.toLowerCase()
  const partial = failures.filter((f) => f.name.toLowerCase().includes(needle))
  if (partial.length === 0) throw new Error(`No failed scenario matches "${target}"`)
  if (partial.length > 1) throw new Error(`"${target}" matches several failures:\n${partial.map((f) => `  - ${f.name}`).join('\n')}`)
  return partial
}
