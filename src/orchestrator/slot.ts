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

const APPIUM_BASE = 4723
const SYSTEM_BASE = 8200

export function slotSpec(
  index: number,
  udid: string,
  stack?: Pick<StackConfig, 'projectName' | 'ports'>,
): SlotSpec {
  const ports: Record<string, number> = {}
  const portSpecs = stack?.ports ?? {}
  for (const [key, spec] of Object.entries(portSpecs)) {
    ports[key] = spec.basePort + index
  }
  return {
    index,
    udid,
    appiumPort: APPIUM_BASE + index,
    systemPort: SYSTEM_BASE + index,
    project: stack ? (index === 0 ? stack.projectName : `${stack.projectName}-${index}`) : undefined,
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

export function chooseDevices(slots: number, ready: string[], explicit: string[]): string[] {
  const candidates = explicit.length > 0 ? explicit : ready.filter((serial) => serial.startsWith('emulator-'))
  const missing = explicit.filter((serial) => !ready.includes(serial))
  if (missing.length > 0) throw new Error(`Not connected: ${missing.join(', ')} (adb lists: ${ready.join(', ') || 'nothing'})`)
  if (candidates.length < slots) {
    throw new Error(
      `${slots} slots need ${slots} emulators but ${candidates.length} are available (${candidates.join(', ') || 'none'}). Pin them with E2E_UDIDS, or start them yourself.`,
    )
  }
  return candidates.slice(0, slots)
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
