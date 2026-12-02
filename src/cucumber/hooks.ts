import { createRequire } from 'node:module'
import path from 'node:path'
import { browser } from '@wdio/globals'
import { syncDeviceClock } from '../android/device.js'
import { screenshot } from '../android/ui.js'
import { getRuntimeConfig, loadConfig } from '../config/loader.js'
import type { ResolvedE2EConfig } from '../config/types.js'
import { log } from './log.js'
import { shortError, writeResult, type ScenarioStatus } from './results.js'

export interface ScenarioHookContext<W = unknown> {
  world: W
  pickle: { name: string }
  config: ResolvedE2EConfig
}

export interface AfterHookContext<W = unknown> extends ScenarioHookContext<W> {
  result?: { status: string; message?: string }
}

export interface AndroidHooksOptions<W = unknown> {
  /** Called during `Before` before clearing and launching the app. */
  beforeScenario?: (ctx: ScenarioHookContext<W>) => Promise<void> | void
  /** Called during `After` after terminating the app. */
  afterScenario?: (ctx: AfterHookContext<W>) => Promise<void> | void
  /** Align device clock with host before & after scenario (default: `true`). */
  syncClock?: boolean
  /** Clear app data and activate the app in `Before` (default: `true`). */
  clearAppData?: boolean
  /** Terminate app in `After` (default: `true`). */
  terminateApp?: boolean
  /** Take a screenshot after every step (default: `true`). */
  screenshotEveryStep?: boolean
  /** Optional explicit Cucumber API override (defaults to active WDIO/project Cucumber singleton). */
  cucumber?: typeof import('@cucumber/cucumber')
}

const pkgRequire = createRequire(import.meta.url)

function resolveCucumber(): typeof import('@cucumber/cucumber') {
  const projectRequire = createRequire(path.join(process.cwd(), 'package.json'))
  const isDryRun = process.env.E2E_CUCUMBER_RUNTIME === 'project' || process.argv.some((arg) => arg.includes('cucumber-js'))
  if (isDryRun) {
    try {
      return projectRequire('@cucumber/cucumber') as typeof import('@cucumber/cucumber')
    } catch {
      return pkgRequire('@cucumber/cucumber') as typeof import('@cucumber/cucumber')
    }
  }
  try {
    const wdioFrameworkEntry = pkgRequire.resolve('@wdio/cucumber-framework')
    return createRequire(wdioFrameworkEntry)('@cucumber/cucumber') as typeof import('@cucumber/cucumber')
  } catch {
    return projectRequire('@cucumber/cucumber') as typeof import('@cucumber/cucumber')
  }
}

async function ensureConfig(): Promise<ResolvedE2EConfig> {
  return getRuntimeConfig() ?? loadConfig({ cwd: process.cwd() })
}

export function registerAndroidHooks<W = unknown>(options: AndroidHooksOptions<W> = {}): void {
  const cucumber = options.cucumber ?? resolveCucumber()
  const { After, AfterStep, Before, BeforeStep, Status } = cucumber
  const shouldSyncClock = options.syncClock ?? true
  const shouldClearAppData = options.clearAppData ?? true
  const shouldTerminateApp = options.terminateApp ?? true
  const shouldScreenshot = options.screenshotEveryStep ?? true

  const statusByCucumber: Partial<Record<string, ScenarioStatus>> = {
    [Status.PASSED]: 'passed',
    [Status.FAILED]: 'failed',
    [Status.UNDEFINED]: 'failed',
    [Status.AMBIGUOUS]: 'failed',
  }

  let scenarioName = 'scenario'
  let stepNumber = 0
  let failedStep: string | undefined
  let failureScreenshot: string | undefined
  let startedAt = Date.now()

  Before(async function ({ pickle }) {
    const config = await ensureConfig()
    scenarioName = pickle.name
    stepNumber = 0
    failedStep = undefined
    failureScreenshot = undefined
    startedAt = Date.now()
    log(`=== Scenario: ${pickle.name}`)

    await options.beforeScenario?.({ world: this as W, pickle, config })

    if (shouldSyncClock) syncDeviceClock(config.udid)
    if (shouldClearAppData) {
      log(`clearing app data (${config.formFactor.appPackage}) and launching the app`)
      await browser.execute('mobile: clearApp', { appId: config.formFactor.appPackage })
      await browser.activateApp(config.formFactor.appPackage)
    }
  })

  BeforeStep(async function ({ pickleStep }) {
    log(`--- ${pickleStep.text}`)
  })

  AfterStep(async function ({ pickleStep, result }) {
    const config = await ensureConfig()
    stepNumber += 1
    if (!shouldScreenshot && result.status !== Status.FAILED) return
    const file = await screenshot(scenarioName, `${String(stepNumber).padStart(2, '0')} ${pickleStep.text}`, config.screenshotDir)
    if (result.status === Status.FAILED) {
      failedStep = pickleStep.text
      failureScreenshot = path.relative(config.rootDir, file)
    }
  })

  After(async function ({ pickle, result }) {
    const config = await ensureConfig()
    if (shouldSyncClock) syncDeviceClock(config.udid)
    if (shouldTerminateApp) {
      log(`closing app (${config.formFactor.appPackage})`)
      await browser.terminateApp(config.formFactor.appPackage)
    }

    await options.afterScenario?.({ world: this as W, pickle, result, config })

    if (config.resultFile) {
      writeResult(config.resultFile, {
        name: pickle.name,
        status: (result && statusByCucumber[result.status]) ?? 'skipped',
        durationMs: Date.now() - startedAt,
        failedStep,
        error: result?.message ? shortError(result.message) : undefined,
        screenshot: failureScreenshot,
        slot: config.slot,
        attempt: config.attempt,
      })
    }
  })
}
