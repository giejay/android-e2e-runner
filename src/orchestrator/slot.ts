import type { PortSpec, StackConfig } from '../config/types.js'

export interface SlotSpec {
  index: number
  udid: string
  appiumPort: number
  systemPort: number
  project?: string
  ports: Record<string, number>
  portSpecs: Record<string, PortSpec>
}

export const APPIUM_BASE = 4723
export const SYSTEM_BASE = 8200
/** The range that adb looks for emulators in. */
const FIRST_EMULATOR_PORT = 5554
const LAST_EMULATOR_PORT = 5584

/**
 * `lane` is the number this slot claimed on the machine; it is the slot's own index unless other runs are going on.
 * `stackNumber` differs from it only for a stack that was started by hand (`E2E_SKIP_STACK=1`).
 */
export function slotSpec(
  index: number,
  udid: string,
  stack?: Pick<StackConfig, 'projectName' | 'ports'>,
  lane: number = index,
  stackNumber: number = lane,
): SlotSpec {
  const ports: Record<string, number> = {}
  const portSpecs = stack?.ports ?? {}
  for (const [key, spec] of Object.entries(portSpecs)) {
    ports[key] = spec.basePort + stackNumber
  }
  return {
    index,
    udid,
    appiumPort: APPIUM_BASE + lane,
    systemPort: SYSTEM_BASE + lane,
    project: stack ? (stackNumber === 0 ? stack.projectName : `${stack.projectName}-${stackNumber}`) : undefined,
    ports,
    portSpecs,
  }
}

export function stackPorts(slot: SlotSpec): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, spec] of Object.entries(slot.portSpecs)) {
    env[spec.envVar] = String(slot.ports[key])
  }
  return env
}

export function stackUrls(slot: SlotSpec): Record<string, string> {
  const urls: Record<string, string> = {}
  for (const [key] of Object.entries(slot.portSpecs)) {
    urls[key] = `http://localhost:${slot.ports[key]}`
  }
  return urls
}

export function stackEnv(slot: SlotSpec): Record<string, string> {
  const env: Record<string, string> = {
    ...stackPorts(slot),
    E2E_SLOT: String(slot.index),
  }
  if (slot.project) env.E2E_COMPOSE_PROJECT = slot.project
  for (const [key, spec] of Object.entries(slot.portSpecs)) {
    if (spec.urlEnvVar) {
      env[spec.urlEnvVar] = `http://localhost:${slot.ports[key]}`
    }
  }
  return env
}

export function reversePorts(slot: SlotSpec): [device: number, host: number][] {
  const pairs: [number, number][] = []
  for (const [key, spec] of Object.entries(slot.portSpecs)) {
    if (spec.deviceReversePort !== undefined) {
      pairs.push([spec.deviceReversePort, slot.ports[key]])
    }
  }
  return pairs
}

export function slotEnv(
  slot: SlotSpec,
  extra: { resultFile: string; attempt: number; configPath?: string; formFactor?: string },
): Record<string, string> {
  return {
    ...stackEnv(slot),
    E2E_UDID: slot.udid,
    E2E_APPIUM_PORT: String(slot.appiumPort),
    E2E_SYSTEM_PORT: String(slot.systemPort),
    E2E_RESULT_FILE: extra.resultFile,
    E2E_ATTEMPT: String(extra.attempt),
    ...(extra.configPath ? { E2E_CONFIG: extra.configPath } : {}),
    ...(extra.formFactor ? { E2E_FORM_FACTOR: extra.formFactor } : {}),
  }
}

/** `inUse`: devices of other runs. They are passed over, and pinning one is an error. */
export function chooseDevices(slots: number, ready: string[], explicit: string[], inUse: string[] = []): string[] {
  const candidates = explicit.length > 0 ? explicit : ready.filter((serial) => serial.startsWith('emulator-') && !inUse.includes(serial))
  const taken = explicit.filter((serial) => inUse.includes(serial))
  if (taken.length > 0) throw new Error(`Another end-to-end run is using ${taken.join(', ')}`)
  const missing = explicit.filter((serial) => !ready.includes(serial))
  if (missing.length > 0) throw new Error(`Not connected: ${missing.join(', ')} (adb lists: ${ready.join(', ') || 'nothing'})`)
  if (candidates.length < slots) {
    throw new Error(
      `${slots} slots need ${slots} emulators but ${candidates.length} are available (${candidates.join(', ') || 'none'}). Pin them with E2E_UDIDS, or start them yourself.`,
    )
  }
  return candidates.slice(0, slots)
}

/** The serials for `count` emulators to start, leaving out those of other runs. */
export function emulatorSerials(count: number, isInUse: (serial: string) => boolean = () => false): string[] {
  const serials: string[] = []
  for (let port = FIRST_EMULATOR_PORT; serials.length < count && port <= LAST_EMULATOR_PORT; port += 2) {
    if (!isInUse(`emulator-${port}`)) serials.push(`emulator-${port}`)
  }
  return serials
}

export const pinnedDevices = (slots: number): string[] =>
  parseDeviceList(process.env.E2E_UDIDS ?? (slots === 1 ? process.env.E2E_UDID : undefined))

export const needsEmulatorStart = (slots: number, ready: string[], pinned: string[]): boolean =>
  pinned.length === 0 && ready.filter((serial) => serial.startsWith('emulator-')).length < slots

export const parseDeviceList = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((serial) => serial.trim())
    .filter(Boolean)
