import { execFileSync } from 'node:child_process'
import path from 'node:path'

const IS_WINDOWS = process.platform === 'win32'

export function adbExecutable(): string {
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT
  return sdk ? path.join(sdk, 'platform-tools', IS_WINDOWS ? 'adb.exe' : 'adb') : 'adb'
}

/** Runs `adb` targeting `udid` (or the sole connected device if `udid` is undefined). */
export function adb(udid: string | undefined, ...args: string[]): string {
  const target = udid ? ['-s', udid] : []
  return execFileSync(adbExecutable(), [...target, ...args], { encoding: 'utf8', timeout: 60_000 }).trim()
}

/** Serial numbers of devices reported as `device` by `adb devices`. */
export function readyDevices(): string[] {
  try {
    return execFileSync(adbExecutable(), ['devices'], { encoding: 'utf8', timeout: 15_000 })
      .split('\n')
      .slice(1)
      .map((line) => line.trim().split(/\s+/))
      .filter(([, state]) => state === 'device')
      .map(([serial]) => serial)
  } catch {
    return []
  }
}
