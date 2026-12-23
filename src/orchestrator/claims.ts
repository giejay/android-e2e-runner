/**
 * What runs on this machine are using, so that they stay out of each other's way. A claim is a file `<name>.<pid>`.
 * Every run writes its own file before it looks for others, so two runs can both back off but never both succeed.
 * A run that gets killed leaves its files behind; they stop counting once that process is gone.
 */
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { readyDevices } from '../android/adb.js'
import { APPIUM_BASE, SYSTEM_BASE } from './slot.js'

export type Release = () => void

/** In the home folder, as the temp folder can differ between shells. */
const DEFAULT_DIR = path.join(os.homedir(), '.android', 'e2e-runner')
/** UiAutomator2 uses system ports 8200 to 8299. */
const MAX_LANES = 100

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Files that this process holds, as a dead run may have had the same pid. */
const held = new Set<string>()

const prefixOf = (name: string) => `${name.replace(/[^\w.-]/g, '_')}.`

/** Files of live runs that claim `name`. Leftovers don't count: a dead pid, or a file from before the last boot. */
function claimants(name: string, dir: string): string[] {
  const prefix = prefixOf(name)
  const bootedAt = Date.now() - os.uptime() * 1000
  return (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
    .filter((entry) => entry.startsWith(prefix) && /^\d+$/.test(entry.slice(prefix.length)))
    .filter((entry) => {
      const file = path.join(dir, entry)
      const pid = Number(entry.slice(prefix.length))
      if (pid === process.pid) return held.has(file)
      const writtenAt = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0
      if (writtenAt >= bootedAt && isAlive(pid)) return true
      fs.rmSync(file, { force: true })
      return false
    })
}

/** Claims `name` for this process, or returns null when another run has it, or wants it at the same moment. */
export function claim(name: string, dir: string = DEFAULT_DIR): Release | null {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${prefixOf(name)}${process.pid}`)
  if (held.has(file)) return null
  held.add(file)
  fs.writeFileSync(file, '')
  const release = () => {
    if (held.delete(file)) fs.rmSync(file, { force: true })
  }
  if (claimants(name, dir).length === 1) return release
  release()
  return null
}

const deviceClaim = (udid: string) => `device-${udid}`

export const claimDevice = (udid: string, dir?: string): Release | null => claim(deviceClaim(udid), dir)

export const isDeviceInUse = (udid: string, dir: string = DEFAULT_DIR): boolean => claimants(deviceClaim(udid), dir).length > 0

/** Connected devices that no other run is using. */
export const freeDevices = (): string[] => readyDevices().filter((udid) => !isDeviceInUse(udid))

export function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
  })
}

export interface Lane {
  number: number
  release: Release
}

/**
 * Claims the lowest number whose Appium and system port are free. The claim is what keeps two runs apart, as the
 * system port is only open while a scenario runs; looking at the ports covers everything that doesn't claim.
 */
export async function claimLane(dir?: string, portFree: (port: number) => Promise<boolean> = isPortFree): Promise<Lane> {
  for (let number = 0; number < MAX_LANES; number++) {
    const release = claim(`lane-${number}`, dir)
    if (!release) continue
    if ((await portFree(APPIUM_BASE + number)) && (await portFree(SYSTEM_BASE + number))) return { number, release }
    release()
  }
  throw new Error(`No free Appium port between ${APPIUM_BASE} and ${APPIUM_BASE + MAX_LANES - 1}`)
}
