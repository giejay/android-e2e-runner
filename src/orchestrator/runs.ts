import fs from 'node:fs'
import path from 'node:path'
import type { ScenarioResult } from '../cucumber/results.js'
import type { PlannedScenario } from './plan.js'

export type RunKind = 'full' | 'partial' | 'retry'

export interface RunScenario extends ScenarioResult {
  uri: string
  line: number
  feature: string
}

export interface RunResults {
  id: string
  kind: RunKind
  formFactor?: string
  startedAt: string
  durationMs: number
  slots: number
  scenarios: RunScenario[]
}

export interface RunPaths {
  id: string
  dir: string
  logsDir: string
  resultsDir: string
}

const latestFile = (kind: 'full' | 'retry', formFactor: string, defaultFormFactor: string): string =>
  `latest-${kind}${formFactor === defaultFormFactor ? '' : `-${formFactor}`}.json`

export const formFactorOf = (results: RunResults, defaultFormFactor = 'tv'): string =>
  results.formFactor ?? defaultFormFactor

const stamp = (date: Date): string => date.toISOString().slice(0, 19).replace(/:/g, '-')

export function createRun(reportsDir: string, kind: RunKind, now: Date): RunPaths {
  const id = `${stamp(now)}-${kind}`
  const dir = path.join(reportsDir, 'runs', id)
  const paths = { id, dir, logsDir: path.join(dir, 'logs'), resultsDir: path.join(dir, 'results') }
  fs.mkdirSync(paths.logsDir, { recursive: true })
  fs.mkdirSync(paths.resultsDir, { recursive: true })
  return paths
}

export const scenarioFileStem = (scenario: Pick<PlannedScenario, 'uri' | 'line'>): string =>
  `${path.basename(scenario.uri, '.feature')}-${scenario.line}`

export function finishRun(
  reportsDir: string,
  run: RunPaths,
  results: RunResults,
  defaultFormFactor = 'tv',
): void {
  const text = JSON.stringify(results, null, 2)
  fs.writeFileSync(path.join(run.dir, 'results.json'), text)
  if (results.kind !== 'partial') {
    fs.writeFileSync(path.join(reportsDir, latestFile(results.kind, formFactorOf(results, defaultFormFactor), defaultFormFactor)), text)
  }
}

function readResults(file: string): RunResults | null {
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as RunResults) : null
}

export const latestFull = (reportsDir: string, formFactor: string, defaultFormFactor = 'tv'): RunResults | null =>
  readResults(path.join(reportsDir, latestFile('full', formFactor, defaultFormFactor)))

export function loadRun(reportsDir: string, id: string): RunResults {
  const runsDir = path.join(reportsDir, 'runs')
  const matches = fs.existsSync(runsDir) ? fs.readdirSync(runsDir).filter((name) => name.startsWith(id)) : []
  if (matches.length === 0) throw new Error(`No run named "${id}" in ${runsDir}`)
  if (matches.length > 1) throw new Error(`"${id}" matches several runs: ${matches.join(', ')}`)
  const results = readResults(path.join(runsDir, matches[0], 'results.json'))
  if (!results) throw new Error(`Run ${matches[0]} has no results.json (it did not finish)`)
  return results
}

export function retryRuns(reportsDir: string, formFactor: string, defaultFormFactor = 'tv'): RunResults[] {
  const runsDir = path.join(reportsDir, 'runs')
  if (!fs.existsSync(runsDir)) return []
  return fs
    .readdirSync(runsDir)
    .filter((name) => name.endsWith('-retry'))
    .sort()
    .reverse()
    .flatMap((name) => readResults(path.join(runsDir, name, 'results.json')) ?? [])
    .filter((run) => formFactorOf(run, defaultFormFactor) === formFactor)
}

export const isFailure = (scenario: RunScenario): boolean => scenario.status === 'failed' || scenario.status === 'error'

export const failuresOf = (results: RunResults): RunScenario[] => results.scenarios.filter(isFailure)
