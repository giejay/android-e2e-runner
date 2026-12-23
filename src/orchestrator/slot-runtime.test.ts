import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { ResolvedE2EConfig } from '../config/types.js'
import { bootEmulators, teardownSlot, type SlotRuntime } from './slot-runtime.js'
import { slotSpec } from './slot.js'

const CONFIG = { keepStack: false, skipStack: false } as ResolvedE2EConfig

test('a run stops the emulators it started, and only those', { skip: process.platform === 'win32' }, async (t) => {
  // An SDK whose adb lists what is in `devices` and takes "emu kill" at its word.
  const sdk = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-'))
  const devices = path.join(sdk, 'devices')
  fs.mkdirSync(path.join(sdk, 'platform-tools'))
  fs.writeFileSync(devices, 'emulator-5554\tdevice\nemulator-5556\tdevice\n')
  fs.writeFileSync(
    path.join(sdk, 'platform-tools', 'adb'),
    `#!/bin/sh
if [ "$1" = devices ]; then echo "List of devices attached"; cat "${devices}"
elif [ "$3 $4" = "emu kill" ]; then grep -v "$2" "${devices}" > "${devices}.new"; mv "${devices}.new" "${devices}"
fi
`,
    { mode: 0o755 },
  )
  const before = process.env.ANDROID_HOME
  process.env.ANDROID_HOME = sdk
  t.after(() => {
    if (before === undefined) delete process.env.ANDROID_HOME
    else process.env.ANDROID_HOME = before
    fs.rmSync(sdk, { recursive: true, force: true })
  })

  const wasOn: SlotRuntime = { spec: slotSpec(0, 'emulator-5554') }
  await bootEmulators([wasOn], { startAvd: 'Any', logsDir: sdk })
  assert.equal(wasOn.startedEmulator, false)
  const started: SlotRuntime = { spec: slotSpec(1, 'emulator-5556'), startedEmulator: true }

  await teardownSlot(started, CONFIG, { logsDir: sdk, keepEmulator: true })
  assert.match(fs.readFileSync(devices, 'utf8'), /5556/)
  for (const runtime of [wasOn, started]) await teardownSlot(runtime, CONFIG, { logsDir: sdk, keepEmulator: false })
  assert.equal(fs.readFileSync(devices, 'utf8'), 'emulator-5554\tdevice\n')
})
