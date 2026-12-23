import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chooseDevices, emulatorSerials, needsEmulatorStart, parseDeviceList, reversePorts, slotEnv, slotSpec, stackPorts } from './slot.js'

const STACK = {
  projectName: 'demo-e2e',
  ports: {
    backend: { envVar: 'E2E_BACKEND_PORT', urlEnvVar: 'E2E_BACKEND_URL', basePort: 18000, deviceReversePort: 18000 },
    mock: { envVar: 'E2E_MOCK_PORT', urlEnvVar: 'E2E_MOCK_URL', basePort: 19000, deviceReversePort: 19000 },
    desktop: { envVar: 'E2E_DESKTOP_PORT', urlEnvVar: 'E2E_DESKTOP_URL', basePort: 15173 },
  },
}

test('slot 0 keeps base ports and compose project', () => {
  const slot = slotSpec(0, 'emulator-5554', STACK)
  assert.equal(slot.appiumPort, 4723)
  assert.equal(slot.systemPort, 8200)
  assert.equal(slot.ports.backend, 18000)
  assert.equal(slot.ports.mock, 19000)
  assert.equal(slot.ports.desktop, 15173)
  assert.equal(slot.project, 'demo-e2e')
})

test('stackless config omits compose project and port maps cleanly', () => {
  const slot = slotSpec(1, 'emulator-5556')
  assert.equal(slot.appiumPort, 4724)
  assert.equal(slot.systemPort, 8201)
  assert.equal(slot.project, undefined)
  assert.deepEqual(slot.ports, {})
  assert.deepEqual(reversePorts(slot), [])
})

test('no two slots share a port or a compose project', () => {
  const slots = [0, 1, 2, 3].map((i) => slotSpec(i, `emulator-${5554 + 2 * i}`, STACK))
  assert.equal(new Set(slots.map((s) => s.appiumPort)).size, 4)
  assert.equal(new Set(slots.map((s) => s.systemPort)).size, 4)
  assert.equal(new Set(slots.map((s) => s.ports.backend)).size, 4)
  assert.equal(new Set(slots.map((s) => s.project)).size, 4)
  assert.equal(slots[2].ports.backend, 18002)
  assert.equal(slots[2].project, 'demo-e2e-2')
})

test('reversePorts includes only ports with deviceReversePort configured', () => {
  assert.deepEqual(reversePorts(slotSpec(2, 'emulator-5558', STACK)), [
    [18000, 18002],
    [19000, 19002],
  ])
})

test('slotEnv exports stack ports, URLs, appium/system ports, and metadata', () => {
  const env = slotEnv(slotSpec(1, 'emulator-5556', STACK), {
    resultFile: '/r/x.json',
    attempt: 2,
    configPath: '/proj/e2e.config.ts',
    formFactor: 'tv',
  })
  assert.equal(env.E2E_UDID, 'emulator-5556')
  assert.equal(env.E2E_APPIUM_PORT, '4724')
  assert.equal(env.E2E_SYSTEM_PORT, '8201')
  assert.equal(env.E2E_COMPOSE_PROJECT, 'demo-e2e-1')
  assert.equal(env.E2E_BACKEND_URL, 'http://localhost:18001')
  assert.equal(env.E2E_DESKTOP_URL, 'http://localhost:15174')
  assert.equal(env.E2E_RESULT_FILE, '/r/x.json')
  assert.equal(env.E2E_ATTEMPT, '2')
  assert.equal(env.E2E_CONFIG, '/proj/e2e.config.ts')
  assert.equal(env.E2E_FORM_FACTOR, 'tv')
  assert.equal(stackPorts(slotSpec(1, 'x', STACK)).E2E_MOCK_PORT, '19001')
})

test('chooseDevices picks ready emulators or pinned serials and errors clearly when missing', () => {
  assert.deepEqual(chooseDevices(2, ['emulator-5554', 'emulator-5556', 'emulator-5558'], []), ['emulator-5554', 'emulator-5556'])
  assert.deepEqual(chooseDevices(1, ['emulator-5554', 'emulator-5556'], ['emulator-5556']), ['emulator-5556'])
  assert.throws(() => chooseDevices(3, ['emulator-5554', 'R58M123'], []), /3 slots need 3 emulators but 1 are available/)
  assert.throws(() => chooseDevices(1, ['emulator-5554'], ['emulator-5556']), /Not connected: emulator-5556/)
})

test('a slot in another lane moves its Appium ports, stack ports and compose project along', () => {
  const slot = slotSpec(0, 'emulator-5560', STACK, 3)
  assert.equal(slot.index, 0)
  assert.equal(slot.appiumPort, 4726)
  assert.equal(slot.systemPort, 8203)
  assert.equal(slot.ports.backend, 18003)
  assert.equal(slot.project, 'demo-e2e-3')
  assert.equal(slotEnv(slot, { resultFile: 'r', attempt: 1 }).E2E_BACKEND_URL, 'http://localhost:18003')
  assert.deepEqual(reversePorts(slot)[0], [18000, 18003])
})

test('a stack that was started by hand keeps its ports, whatever the lane', () => {
  const slot = slotSpec(0, 'emulator-5560', STACK, 3, 0)
  assert.equal(slot.appiumPort, 4726)
  assert.equal(slot.ports.backend, 18000)
  assert.equal(slot.project, 'demo-e2e')
})

test('devices of another run are passed over, and refused when pinned', () => {
  const ready = ['emulator-5554', 'emulator-5556', 'emulator-5558']
  assert.deepEqual(chooseDevices(2, ready, [], ['emulator-5554']), ['emulator-5556', 'emulator-5558'])
  assert.throws(() => chooseDevices(3, ready, [], ['emulator-5554']), /3 slots need 3 emulators but 2 are available/)
  assert.throws(() => chooseDevices(1, ready, ['emulator-5554'], ['emulator-5554']), /Another end-to-end run is using emulator-5554/)
})

test('emulatorSerials skips those of other runs and stays in adb\'s range', () => {
  assert.deepEqual(emulatorSerials(3), ['emulator-5554', 'emulator-5556', 'emulator-5558'])
  assert.deepEqual(emulatorSerials(2, (serial) => serial === 'emulator-5554'), ['emulator-5556', 'emulator-5558'])
  assert.equal(emulatorSerials(100).at(-1), 'emulator-5584')
})

test('parseDeviceList and needsEmulatorStart handle pinned vs unpinned emulators', () => {
  assert.deepEqual(parseDeviceList(' emulator-5554, emulator-5556 ,'), ['emulator-5554', 'emulator-5556'])
  assert.deepEqual(parseDeviceList(undefined), [])
  assert.equal(needsEmulatorStart(1, [], []), true)
  assert.equal(needsEmulatorStart(3, ['emulator-5554'], []), true)
  assert.equal(needsEmulatorStart(2, ['emulator-5554', 'emulator-5556'], []), false)
  assert.equal(needsEmulatorStart(1, [], ['R58M123']), false)
})
