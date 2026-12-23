import fs from 'node:fs'
import path from 'node:path'
import { adb } from '../android/adb.js'
import { ensureAppInstalled } from '../android/device.js'
import type { ResolvedE2EConfig } from '../config/types.js'
import { createStack, requireRunningService, type Stack } from '../stack/stack.js'
import { startAppium, startEmulator, stopEmulator, type AppiumServer } from './processes.js'
import { reversePorts, stackPorts, stackUrls, type SlotSpec } from './slot.js'

export interface SlotRuntime {
  spec: SlotSpec
  stack?: Stack
  appium?: AppiumServer
  /** This run started the emulator, so it also stops it. */
  startedEmulator?: boolean
}

export interface SetupOptions {
  startAvd?: string
  logsDir: string
}

export function createRuntime(spec: SlotSpec, config: ResolvedE2EConfig): SlotRuntime {
  const stack = config.stack && spec.project
    ? createStack({
        composeFile: config.stack.composeFile,
        cwd: config.rootDir,
        project: spec.project,
        startProfiles: config.stack.startProfiles,
        profiles: config.stack.profiles,
        ports: stackPorts(spec),
      })
    : undefined
  return { spec, stack }
}

export async function setupSlot(runtime: SlotRuntime, config: ResolvedE2EConfig, options: SetupOptions): Promise<void> {
  const { spec } = runtime
  for (const [devicePort, hostPort] of reversePorts(spec)) {
    adb(spec.udid, 'reverse', `tcp:${devicePort}`, `tcp:${hostPort}`)
  }
  ensureAppInstalled({
    udid: spec.udid,
    apkPath: config.formFactor.resolveApkPath(),
    appPackage: config.formFactor.appPackage,
  })
  runtime.appium = await startAppium(spec.appiumPort, path.join(options.logsDir, `appium-${spec.index}.log`), {
    appiumHome: config.appiumHome,
    cwd: config.rootDir,
  })
  if (runtime.stack && config.stack) {
    if (config.skipStack) {
      const checkUrl = config.stack.healthcheckUrl?.(spec.ports)
      if (checkUrl) await requireRunningService(checkUrl, `${config.stack.projectName} stack`)
    } else {
      await runtime.stack.start({ build: !config.stack.buildBeforeSlots })
    }
    if (config.stack.onSlotReady) {
      await config.stack.onSlotReady({
        index: spec.index,
        udid: spec.udid,
        project: spec.project,
        ports: spec.ports,
        urls: stackUrls(spec),
      })
    }
  }
}

export async function bootEmulators(runtimes: SlotRuntime[], options: SetupOptions): Promise<SlotRuntime[]> {
  if (!options.startAvd) return runtimes
  const booted: SlotRuntime[] = []
  for (const runtime of runtimes) {
    try {
      runtime.startedEmulator = await startEmulator(options.startAvd, runtime.spec.udid, path.join(options.logsDir, `emulator-${runtime.spec.index}.log`))
      booted.push(runtime)
    } catch (error) {
      console.error(`✖ slot ${runtime.spec.index} (${runtime.spec.udid}) could not start: ${error}`)
    }
  }
  return booted
}

export async function buildImages(runtime: SlotRuntime, config: ResolvedE2EConfig): Promise<void> {
  if (runtime.stack && config.stack && !config.skipStack && config.stack.buildBeforeSlots) {
    await runtime.stack.build()
  }
}

export async function teardownSlot(
  runtime: SlotRuntime,
  config: ResolvedE2EConfig,
  options: SetupOptions & { keepEmulator: boolean },
): Promise<void> {
  runtime.appium?.stop()
  if (runtime.stack && !config.skipStack) {
    const logFile = path.join(options.logsDir, `stack-${runtime.spec.index}.log`)
    fs.writeFileSync(logFile, await runtime.stack.logs().catch((error) => `could not read the stack logs: ${error}`))
    if (!config.keepStack) await runtime.stack.stop()
  }
  if (runtime.startedEmulator && !options.keepEmulator) await stopEmulator(runtime.spec.udid)
}
