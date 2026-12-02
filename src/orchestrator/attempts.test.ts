import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ScenarioResult, ScenarioStatus } from '../cucumber/results.js'
import { DEFAULT_TRIES_PER_SCENARIO, runTries } from './attempts.js'

const outcome = (status: ScenarioStatus, attempt: number): ScenarioResult => ({
  name: 'S',
  status,
  durationMs: 1,
  slot: 0,
  attempt,
})

function scripted(statuses: ScenarioStatus[]) {
  const calls: number[] = []
  const run = async (attempt: number) => {
    calls.push(attempt)
    return outcome(statuses[calls.length - 1], attempt)
  }
  return { run, calls }
}

test('a scenario that passes on the first try runs once and stays passed', async () => {
  const { run, calls } = scripted(['passed'])
  const result = await runTries(run, 1)
  assert.equal(result.status, 'passed')
  assert.deepEqual(calls, [1])
})

test('a failure is tried again and a pass after it is flaky', async () => {
  const { run, calls } = scripted(['failed', 'passed'])
  const result = await runTries(run, 1)
  assert.equal(result.status, 'flaky')
  assert.equal(result.attempt, 2)
  assert.deepEqual(calls, [1, 2])
})

test('a scenario that fails every try stops after the last try', async () => {
  const { run, calls } = scripted(['failed', 'error', 'failed'])
  const result = await runTries(run, 1)
  assert.equal(result.status, 'failed')
  assert.equal(calls.length, DEFAULT_TRIES_PER_SCENARIO)
})

test('each failed try that is followed by another one is announced with the number of that try', async () => {
  const { run } = scripted(['failed', 'failed', 'failed'])
  const announced: number[] = []
  await runTries(run, 1, (_failed, next) => announced.push(next))
  assert.deepEqual(announced, [2, 3])
})

test('a retry run starts counting at its own attempt number', async () => {
  const { run, calls } = scripted(['failed', 'passed'])
  const result = await runTries(run, 2)
  assert.deepEqual(calls, [2, 3])
  assert.equal(result.status, 'flaky')
})

test('an unknown outcome such as skipped is not retried', async () => {
  const { run, calls } = scripted(['skipped'])
  const result = await runTries(run, 1)
  assert.equal(result.status, 'skipped')
  assert.deepEqual(calls, [1])
})
