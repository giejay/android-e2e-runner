import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { getRuntimeConfig } from '../config/loader.js'
import { log } from '../cucumber/log.js'
import { adb as adbFor } from './adb.js'

const MAX_CLOCK_DRIFT_MS = 60_000
const HOUR_MS = 3_600_000

function activeUdid(explicit?: string): string | undefined {
  return explicit ?? getRuntimeConfig()?.udid ?? (process.env.E2E_UDID || undefined)
}

/** Aligns the device clock with the host if drifted by more than 60s (important for snapshot-resumed emulators). */
export function syncDeviceClock(udid?: string): void {
  const target = activeUdid(udid)
  const deviceNow = Number(adbFor(target, 'shell', 'date', '+%s')) * 1000
  const drift = Date.now() - deviceNow
  if (Math.abs(drift) < MAX_CLOCK_DRIFT_MS) return
  log(`device clock is ${Math.round(drift / 60_000)} min off from the host; setting it`)
  adbFor(target, 'shell', 'cmd', 'alarm', 'set-time', String(Date.now()))
}

export function advanceDeviceClock(hours: number, udid?: string): void {
  const target = activeUdid(udid)
  log(`moving the device clock ${hours} h ahead`)
  adbFor(target, 'shell', 'cmd', 'alarm', 'set-time', String(Date.now() + hours * HOUR_MS))
}

export function deviceHourLabel(udid?: string): string {
  return `${adbFor(activeUdid(udid), 'shell', 'date', '+%H').trim().padStart(2, '0')}:00`
}

function sha256Of(file: string): string {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function markerPath(appPackage: string): string {
  return `/data/local/tmp/${appPackage}-e2e-installed.sha256`
}

function isInstalled(udid: string | undefined, appPackage: string): boolean {
  return adbFor(udid, 'shell', 'pm', 'list', 'packages', appPackage)
    .split('\n')
    .some((line) => line.trim() === `package:${appPackage}`)
}

function installedHash(udid: string | undefined, appPackage: string): string | null {
  try {
    return adbFor(udid, 'shell', 'cat', markerPath(appPackage)) || null
  } catch {
    return null
  }
}

export interface EnsureAppInstalledOptions {
  udid?: string
  apkPath?: string
  appPackage?: string
}

/**
 * Installs `apkPath` on `udid` only when the package is missing or its SHA-256 hash differs from the installed marker.
 * Falls back to uninstall + fresh install if an in-place update fails due to mismatched signatures.
 */
export function ensureAppInstalled(options: EnsureAppInstalledOptions = {}): void {
  const cfg = getRuntimeConfig()
  const udid = activeUdid(options.udid)
  const apkPath = options.apkPath ?? cfg?.formFactor.resolveApkPath()
  const appPackage = options.appPackage ?? cfg?.formFactor.appPackage
  if (!apkPath || !appPackage) {
    throw new Error('ensureAppInstalled requires apkPath and appPackage (or an active runtime config)')
  }

  const hash = sha256Of(apkPath)
  if (isInstalled(udid, appPackage) && installedHash(udid, appPackage) === hash) {
    log(`${appPackage} is already up to date, not reinstalling`)
    return
  }
  log(`installing ${path.basename(apkPath)} as ${appPackage}`)
  try {
    adbFor(udid, 'install', '-r', '-d', apkPath)
  } catch (updateError) {
    const firstLine = String(updateError).split('\n')[0]
    log(`updating in place failed (${firstLine}); reinstalling from scratch`)
    if (isInstalled(udid, appPackage)) adbFor(udid, 'uninstall', appPackage)
    adbFor(udid, 'install', apkPath)
  }
  adbFor(udid, 'shell', `echo ${hash} > ${markerPath(appPackage)}`)
}

export interface ClearAndLaunchOptions {
  udid?: string
  appPackage?: string
  appActivity?: string
  extras?: Record<string, string | boolean | number>
}

/** Clears app data via `pm clear` and launches `appPackage/appActivity` with optional typed intent extras. */
export function clearAndLaunchApp(options: ClearAndLaunchOptions = {}): void {
  const cfg = getRuntimeConfig()
  const udid = activeUdid(options.udid)
  const appPackage = options.appPackage ?? cfg?.formFactor.appPackage
  const appActivity = options.appActivity ?? cfg?.formFactor.appActivity
  if (!appPackage || !appActivity) {
    throw new Error('clearAndLaunchApp requires appPackage and appActivity (or an active runtime config)')
  }

  log(`clearing ${appPackage} data and launching ${appActivity}`)
  adbFor(udid, 'shell', 'pm', 'clear', appPackage)
  const extraFlags: string[] = []
  for (const [key, value] of Object.entries(options.extras ?? {})) {
    if (typeof value === 'boolean') extraFlags.push('--ez', key, String(value))
    else if (typeof value === 'number' && Number.isInteger(value)) extraFlags.push('--ei', key, String(value))
    else extraFlags.push('--es', key, String(value))
  }
  adbFor(udid, 'shell', 'am', 'start', '-n', `${appPackage}/${appActivity}`, ...extraFlags)
}
