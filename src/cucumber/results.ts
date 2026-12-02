import fs from 'node:fs'
import path from 'node:path'

export type ScenarioStatus = 'passed' | 'failed' | 'error' | 'skipped' | 'flaky'

export interface ScenarioResult {
  name: string
  status: ScenarioStatus
  durationMs: number
  failedStep?: string
  error?: string
  /** Screenshot path relative to the project's E2E root directory. */
  screenshot?: string
  slot: number
  attempt: number
}

export function writeResult(file: string, result: ScenarioResult): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(result, null, 2))
}

export function readResult(file: string): ScenarioResult | null {
  if (!fs.existsSync(file)) return null
  return JSON.parse(fs.readFileSync(file, 'utf8')) as ScenarioResult
}

const MAX_ERROR_CHARS = 1500

export const shortError = (message: string): string =>
  message.length > MAX_ERROR_CHARS ? `${message.slice(0, MAX_ERROR_CHARS)}…` : message
