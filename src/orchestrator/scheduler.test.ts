import assert from 'node:assert/strict'
import { test } from 'node:test'
import { orderByDuration, runScheduled } from './scheduler.js'

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

test('three slots run ten scenarios once each', async () => {
  const scenarios = Array.from({ length: 10 }, (_, i) => `s${i}`)
  const running = new Set<string>()
  const runs: string[] = []
  let peak = 0
  const outcome = await runScheduled(scenarios, [0, 1, 2], {
    async runOne(_slot, scenario) {
      assert.ok(!running.has(scenario), `${scenario} runs twice at once`)
      running.add(scenario)
      peak = Math.max(peak, running.size)
      runs.push(scenario)
      await tick()
      running.delete(scenario)
      return 'passed'
    },
  })
  assert.deepEqual([...runs].sort(), [...scenarios].sort())
  assert.equal(peak, 3)
  assert.equal(outcome.results.length, 10)
  assert.deepEqual(outcome.unrun, [])
})

test('a free slot takes the next pending scenario immediately', async () => {
  const order: string[] = []
  const releases = new Map<string, () => void>()
  const outcome = runScheduled(['a', 'b', 'c'], [0, 1], {
    runOne: (slot, scenario) => {
      order.push(`${slot}:${scenario}`)
      return new Promise<string>((resolve) => releases.set(scenario, () => resolve(scenario)))
    },
  })
  await tick()
  assert.deepEqual(order, ['0:a', '1:b'])
  releases.get('b')?.()
  await tick()
  assert.deepEqual(order, ['0:a', '1:b', '1:c'])
  releases.get('a')?.()
  releases.get('c')?.()
  await outcome
})

test('a lost slot puts its scenario back and others finish it', async () => {
  const lost: number[] = []
  const outcome = await runScheduled(['a', 'b', 'c', 'd'], [0, 1], {
    async runOne(slot, scenario) {
      if (slot === 1 && scenario === 'b') throw new Error('emulator died')
      await tick()
      return `${slot}:${scenario}`
    },
    onSlotLost: (slot) => lost.push(slot),
  })
  assert.deepEqual(lost, [1])
  assert.deepEqual(outcome.lostSlots, [1])
  assert.deepEqual(outcome.results.map((r) => r.scenario).sort(), ['a', 'b', 'c', 'd'])
  assert.ok(outcome.results.filter((r) => r.scenario === 'b').every((r) => r.slot === 0))
  assert.deepEqual(outcome.unrun, [])
})

test('when every slot is lost remaining scenarios are unrun', async () => {
  const outcome = await runScheduled(['a', 'b'], [0], {
    runOne: () => Promise.reject(new Error('gone')),
  })
  assert.deepEqual(outcome.unrun, ['a', 'b'])
  assert.deepEqual(outcome.results, [])
})

test('orderByDuration puts longest known scenarios first and unknowns last', () => {
  const durations: Record<string, number> = { a: 10, c: 90, e: 50 }
  assert.deepEqual(
    orderByDuration(['a', 'b', 'c', 'd', 'e'], (s) => durations[s]),
    ['c', 'e', 'a', 'b', 'd'],
  )
})
