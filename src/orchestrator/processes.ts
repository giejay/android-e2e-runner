import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { adb, adbExecutable, readyDevices } from '../android/adb.js'

const IS_WINDOWS = process.platform === 'win32'
const POLL_MS = 1000
const APPIUM_START_TIMEOUT_MS = 60_000
const EMULATOR_BOOT_TIMEOUT_MS = 5 * 60_000
const EMULATOR_STOP_TIMEOUT_MS = 60_000
const pkgRequire = createRequire(import.meta.url)

/** Kills a child process and its descendants (Windows `child.kill()` only hits the direct process). */
export function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return
  if (IS_WINDOWS) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])
  else child.kill('SIGKILL')
}

async function waitUntil(
  what: string,
  timeoutMs: number,
  ready: () => Promise<boolean> | boolean,
  failed: () => string | null,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const reason = failed()
    if (reason) throw new Error(`${what}: ${reason}`)
    if (await ready()) return
    await sleep(POLL_MS)
  }
  throw new Error(`${what}: not ready after ${Math.round(timeoutMs / 1000)} s`)
}

export interface AppiumServer {
  stop(): void
}

export function resolveAppiumEntry(cwd?: string): string {
  if (cwd) {
    try {
      const projectRequire = createRequire(path.join(cwd, 'package.json'))
      return projectRequire.resolve('appium/index.js')
    } catch {
      // fall back to runner's own dependency
    }
  }
  return pkgRequire.resolve('appium/index.js')
}

export async function startAppium(
  port: number,
  logFile: string,
  options: { appiumHome: string; cwd: string },
): Promise<AppiumServer> {
  fs.mkdirSync(path.dirname(logFile), { recursive: true })
  const log = fs.openSync(logFile, 'w')
  const env = { ...process.env, APPIUM_HOME: options.appiumHome }
  const appiumEntry = resolveAppiumEntry(options.cwd)
  const child = spawn(
    process.execPath,
    [appiumEntry, '--address', '127.0.0.1', '--port', String(port), '--log-no-colors'],
    {
      cwd: options.cwd,
      env,
      stdio: ['ignore', log, log],
    },
  )
  fs.closeSync(log)
  try {
    await waitUntil(
      `Appium on port ${port}`,
      APPIUM_START_TIMEOUT_MS,
      async () => (await fetch(`http://127.0.0.1:${port}/status`).catch(() => null))?.ok === true,
      () => (child.exitCode !== null ? `exited with ${child.exitCode}, see ${logFile}` : null),
    )
  } catch (error) {
    killTree(child)
    throw error
  }
  return { stop: () => killTree(child) }
}

function emulatorExecutable(): string {
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT
  if (!sdk) throw new Error('ANDROID_HOME (or ANDROID_SDK_ROOT) is not set; it is needed to find the emulator')
  return path.join(sdk, 'emulator', IS_WINDOWS ? 'emulator.exe' : 'emulator')
}

export const emulatorPort = (udid: string): number => Number(udid.replace('emulator-', ''))

/** Returns false when the emulator was already on; it is then not this run's to stop. */
export async function startEmulator(avd: string, udid: string, logFile: string): Promise<boolean> {
  if (readyDevices().includes(udid)) return false
  fs.mkdirSync(path.dirname(logFile), { recursive: true })
  const log = fs.openSync(logFile, 'w')
  const child = spawn(
    emulatorExecutable(),
    ['-avd', avd, '-port', String(emulatorPort(udid)), '-read-only', '-no-snapshot-save', '-no-boot-anim'],
    {
      detached: true,
      stdio: ['ignore', log, log],
    },
  )
  child.unref()
  fs.closeSync(log)
  try {
    await waitUntil(
      `emulator ${udid} (AVD ${avd})`,
      EMULATOR_BOOT_TIMEOUT_MS,
      () => isBooted(udid),
      () => (child.exitCode !== null ? `exited with ${child.exitCode}${exitHint(logFile)}, see ${logFile}` : null),
    )
    return true
  } catch (error) {
    killTree(child)
    throw error
  }
}

function isBooted(udid: string): boolean {
  try {
    return readyDevices().includes(udid) && adb(udid, 'shell', 'getprop', 'sys.boot_completed') === '1'
  } catch {
    return false
  }
}

function exitHint(logFile: string): string {
  const text = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : ''
  return text.includes('Another emulator instance is running')
    ? ' (an instance of this AVD runs without -read-only; stop it, or start every instance with -read-only, e.g. through `android-e2e emulators start N`)'
    : ''
}

export async function stopEmulator(udid: string): Promise<void> {
  if (!readyDevices().includes(udid)) return
  spawnSync(adbExecutable(), ['-s', udid, 'emu', 'kill'], { timeout: 30_000 })
  await waitUntil(`emulator ${udid} shutting down`, EMULATOR_STOP_TIMEOUT_MS, () => !readyDevices().includes(udid), () => null)
}
