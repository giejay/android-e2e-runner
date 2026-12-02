import type { ScenarioResult } from '../cucumber/results.js'

export const DEFAULT_TRIES_PER_SCENARIO = 3

const isFailed = (result: ScenarioResult): boolean => result.status === 'failed' || result.status === 'error'

export async function runTries(
  runTry: (attempt: number) => Promise<ScenarioResult>,
  firstAttempt: number,
  onFailedTry?: (failed: ScenarioResult, nextAttempt: number) => void,
  maxTries: number = DEFAULT_TRIES_PER_SCENARIO,
): Promise<ScenarioResult> {
  for (let tryIndex = 0; ; tryIndex += 1) {
    const attempt = firstAttempt + tryIndex
    const result = await runTry(attempt)
    if (result.status === 'passed') return tryIndex === 0 ? result : { ...result, status: 'flaky' }
    if (!isFailed(result) || tryIndex + 1 >= maxTries) return result
    onFailedTry?.(result, attempt + 1)
  }
}
