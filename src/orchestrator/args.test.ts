import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCli } from './args.js'

test('defaults to one slot and no filters', () => {
  const args = parseCli([], {})
  assert.equal(args.slots, 1)
  assert.equal(args.feature, undefined)
  assert.equal(args.formFactor, undefined)
  assert.equal(args.config, undefined)
  assert.equal(args.startEmulators, false)
})

test('--slots wins over E2E_SLOTS, which wins over the default', () => {
  assert.equal(parseCli(['--slots', '4'], { E2E_SLOTS: '2' }).slots, 4)
  assert.equal(parseCli([], { E2E_SLOTS: '2' }).slots, 2)
})

test('--form-factor and --config override env variables', () => {
  const args = parseCli(['--form-factor', 'phone', '--config', './custom.config.ts'], {
    E2E_FORM_FACTOR: 'tv',
    E2E_CONFIG: './other.config.ts',
  })
  assert.equal(args.formFactor, 'phone')
  assert.equal(args.config, './custom.config.ts')
})

test('rejects a slot count that is not a positive whole number', () => {
  assert.throws(() => parseCli(['--slots', '0'], {}), /--slots/)
  assert.throws(() => parseCli(['--slots', 'many'], {}), /--slots/)
})

test('keeps positionals (retry target) next to flags', () => {
  const args = parseCli(['My scenario', '--from', '2026-11-02', '--all'], {})
  assert.deepEqual(args.positionals, ['My scenario'])
  assert.equal(args.from, '2026-11-02')
  assert.equal(args.all, true)
})

test('rejects unknown flags instead of passing them on silently', () => {
  assert.throws(() => parseCli(['--spec', 'features/x.feature'], {}))
})
