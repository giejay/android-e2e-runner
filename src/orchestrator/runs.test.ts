import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { formatReport, selectFailures } from './report.js'
import { createRun, failuresOf, finishRun, latestFull, loadRun, retryRuns, type RunKind, type RunResults, type RunScenario } from './runs.js'

function scenario(name: string, status: RunScenario['status'], extra: Partial<RunScenario> = {}): RunScenario {
  return { uri: 'features/guide.feature', line: 3, feature: 'Guide', name, status, durationMs: 1000, slot: 0, attempt: 1, ...extra }
}

function results(id: string, kind: RunKind, scenarios: RunScenario[]): RunResults {
  return { id, kind, startedAt: '2026-11-02T14:03:00.000Z', durationMs: 21 * 60_000, slots: 4, scenarios }
}

const hash = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

function reportsDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-runs-'))
}

function store(dir: string, kind: RunKind, at: string, scenarios: RunScenario[], formFactor?: string): RunResults {
  const run = createRun(dir, kind, new Date(at))
  const data = { ...results(run.id, kind, scenarios), ...(formFactor ? { formFactor } : {}) }
  finishRun(dir, run, data, 'tv')
  return data
}

const FAILED = [
  scenario('Passes', 'passed'),
  scenario('Leaving stops', 'failed', { failedStep: 'I see the guide', error: 'Timed out after 20s' }),
  scenario('Search broke', 'error'),
]

test('a full run writes latest-full.json for the default form factor', () => {
  const dir = reportsDir()
  const full = store(dir, 'full', '2026-11-02T14:03:09Z', FAILED)
  assert.deepEqual(latestFull(dir, 'tv', 'tv'), full)
  assert.equal(full.id, '2026-11-02T14-03-09-full')
})

test('a retry or partial run does not modify latest-full.json', () => {
  const dir = reportsDir()
  store(dir, 'full', '2026-11-02T14:03:09Z', FAILED)
  const before = hash(path.join(dir, 'latest-full.json'))
  store(dir, 'retry', '2026-11-02T15:00:00Z', [scenario('Leaving stops', 'passed', { attempt: 2 })])
  store(dir, 'partial', '2026-11-02T16:00:00Z', [scenario('Passes', 'passed')])
  assert.equal(hash(path.join(dir, 'latest-full.json')), before)
  assert.ok(fs.existsSync(path.join(dir, 'latest-retry.json')))
})

test('non-default form factor runs keep separate latest files', () => {
  const dir = reportsDir()
  const tv = store(dir, 'full', '2026-11-02T14:03:09Z', FAILED)
  const phone = store(dir, 'full', '2026-11-02T15:00:00Z', [scenario('On the phone', 'failed')], 'phone')
  store(dir, 'retry', '2026-11-02T16:00:00Z', [scenario('On the phone', 'passed', { attempt: 2 })], 'phone')

  assert.deepEqual(latestFull(dir, 'tv', 'tv'), tv)
  assert.deepEqual(latestFull(dir, 'phone', 'tv'), phone)
  assert.ok(fs.existsSync(path.join(dir, 'latest-retry-phone.json')))
  assert.ok(!fs.existsSync(path.join(dir, 'latest-retry.json')))
  assert.deepEqual(retryRuns(dir, 'tv', 'tv'), [])
  assert.equal(retryRuns(dir, 'phone', 'tv').length, 1)
})

test('failuresOf lists failed and error scenarios in run order', () => {
  assert.deepEqual(
    failuresOf(results('x', 'full', FAILED)).map((s) => s.name),
    ['Leaving stops', 'Search broke'],
  )
})

test('loadRun finds a run by unique prefix and rejects unknown or ambiguous ones', () => {
  const dir = reportsDir()
  store(dir, 'full', '2026-11-02T14:03:09Z', FAILED)
  store(dir, 'retry', '2026-11-02T14:10:00Z', FAILED)
  assert.equal(loadRun(dir, '2026-11-02T14-03').kind, 'full')
  assert.throws(() => loadRun(dir, '2026-11-02'), /several runs/)
  assert.throws(() => loadRun(dir, '2027'), /No run named/)
})

test('formatReport numbers failures and shows latest retry outcome', () => {
  const dir = reportsDir()
  const full = store(dir, 'full', '2026-11-02T14:03:09Z', FAILED)
  store(dir, 'retry', '2026-11-02T14:30:00Z', [scenario('Leaving stops', 'failed', { error: 'still broken' })])
  store(dir, 'retry', '2026-11-02T15:00:00Z', [scenario('Leaving stops', 'passed')])
  const text = formatReport(full, retryRuns(dir, 'tv', 'tv'))
  assert.match(text, /1\/3 passed, 0 flaky, 1 failed, 1 error/)
  assert.match(text, /#1 FAILED Guide › Leaving stops/)
  assert.match(text, /step: "I see the guide"/)
  assert.match(text, /#2 ERROR\s+Guide › Search broke/)
  assert.match(text, /last retry: passed/)
  assert.equal(text.match(/last retry/g)?.length, 1)
})

test('selectFailures resolves index, exact name, unique substring and rejects the rest', () => {
  const failures = failuresOf(results('x', 'full', [...FAILED, scenario('Search also broke', 'failed')]))
  assert.deepEqual(selectFailures(failures, '2').map((f) => f.name), ['Search broke'])
  assert.deepEqual(selectFailures(failures, 'Search broke').map((f) => f.name), ['Search broke'])
  assert.deepEqual(selectFailures(failures, 'leaving').map((f) => f.name), ['Leaving stops'])
  assert.throws(() => selectFailures(failures, 'search'), /matches several/)
  assert.throws(() => selectFailures(failures, '9'), /No failure #9/)
  assert.throws(() => selectFailures(failures, '0'), /No failure #0/)
  assert.throws(() => selectFailures(failures, 'nothing'), /No failed scenario/)
  assert.throws(() => selectFailures([], '1'), /no failures/)
})
