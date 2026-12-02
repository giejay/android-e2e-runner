import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { buildWdioTagExpression, matchesFilter, planScenarios, scenariosOfSource } from './plan.js'

const SOURCE = `Feature: Guide

  Scenario: First
    Given a

  @wip
  Scenario: Not ready
    Given b

  @skip
  Scenario: Parked
    Given c

  Scenario Outline: Per <x>
    Given <x>

    Examples:
      | x |
      | 1 |
      | 2 |
`

test('scenariosOfSource lists scenarios with their line and skips @wip and @skip', () => {
  const scenarios = scenariosOfSource('features/guide.feature', SOURCE)
  assert.deepEqual(
    scenarios.map((s) => [s.name, s.line]),
    [
      ['First', 3],
      ['Per 1', 19],
      ['Per 2', 20],
    ],
  )
  assert.equal(scenarios[0].feature, 'Guide')
})

const PHONE_SOURCE = `Feature: Pairing

  Scenario: On the TV
    Given a

  @phone
  Scenario: On the phone
    Given b
`

test('form factor tagFilter separates TV and phone scenarios', () => {
  assert.deepEqual(
    scenariosOfSource('features/pairing.feature', PHONE_SOURCE, { tagFilter: { exclude: ['@phone'] } }).map((s) => s.name),
    ['On the TV'],
  )
  assert.deepEqual(
    scenariosOfSource('features/pairing.feature', PHONE_SOURCE, { tagFilter: { include: ['@phone'] } }).map((s) => s.name),
    ['On the phone'],
  )
})

test('buildWdioTagExpression matches include/exclude tags consistently', () => {
  assert.equal(buildWdioTagExpression(['@wip', '@skip'], { exclude: ['@phone'] }), 'not @phone and not @wip and not @skip')
  assert.equal(buildWdioTagExpression(['@wip', '@skip'], { include: ['@phone'] }), '@phone and not @wip and not @skip')
  assert.equal(buildWdioTagExpression(['@wip', '@skip'], undefined), 'not @wip and not @skip')
})

test('matchesFilter matches feature file, feature title and scenario name', () => {
  const [first] = scenariosOfSource('features/guide.feature', SOURCE)
  assert.ok(matchesFilter(first, {}))
  assert.ok(matchesFilter(first, { feature: 'guide' }))
  assert.ok(!matchesFilter(first, { feature: 'search' }))
  assert.ok(matchesFilter(first, { name: 'FIR' }))
  assert.ok(!matchesFilter(first, { feature: 'guide', name: 'second' }))
})

test('planScenarios walks custom featuresDir recursively and builds relative URIs', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-plan-'))
  const nested = path.join(root, 'specs', 'tv')
  fs.mkdirSync(nested, { recursive: true })
  fs.writeFileSync(path.join(nested, 'sample.feature'), 'Feature: Nested\n\n  Scenario: Works\n    Given a\n')

  const scenarios = planScenarios({ rootDir: root, featuresDir: path.join(root, 'specs') })
  assert.equal(scenarios.length, 1)
  assert.equal(scenarios[0].uri, 'specs/tv/sample.feature')
  assert.equal(scenarios[0].line, 3)
  assert.equal(scenarios[0].feature, 'Nested')
})
