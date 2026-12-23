#!/usr/bin/env node
/**
 * CLI binary `android-e2e`:
 *   run        [--config <file>] [--form-factor <name>] [--slots N] [--feature F] [--name N] [--start-emulators] [--build-apk] [--skip-static] [--static-only]
 *   report     [--config <file>] [--form-factor <name>]
 *   retry      <n | "scenario name"> | --all [--from <run>] [--slots N] [--config <file>] [--form-factor <name>]
 *   emulators  start|stop <count> [--config <file>] [--form-factor <name>]
 *   dry-run    [--config <file>] [--form-factor <name>]
 *   setup:appium [--config <file>] [--form-factor <name>]
 */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { loadConfig } from './config/loader.js'
import type { ResolvedE2EConfig } from './config/types.js'
import { parseCli, type CliArgs } from './orchestrator/args.js'
import { freeDevices, isDeviceInUse } from './orchestrator/claims.js'
import { planScenarios, type PlannedScenario } from './orchestrator/plan.js'
import { buildApk, preflight, runDryRun, staticChecks } from './orchestrator/preflight.js'
import { resolveAppiumEntry, startEmulator, stopEmulator } from './orchestrator/processes.js'
import { formatReport, selectFailures } from './orchestrator/report.js'
import { executeRun } from './orchestrator/run.js'
import { failuresOf, formFactorOf, latestFull, loadRun, retryRuns, type RunKind } from './orchestrator/runs.js'
import { emulatorSerials, needsEmulatorStart, pinnedDevices } from './orchestrator/slot.js'

function fail(message: string): number {
  console.error(`\n✖ ${message}`)
  return 1
}

const startsEmulators = (config: ResolvedE2EConfig, slots: number, args: CliArgs): boolean =>
  args.startEmulators || needsEmulatorStart(slots, freeDevices(), pinnedDevices(slots))

const avdFor = (config: ResolvedE2EConfig, args: CliArgs, slots = args.slots): string | undefined =>
  startsEmulators(config, slots, args) ? config.avd : undefined

function finish(outcome: { ok: boolean; runId: string }, config: ResolvedE2EConfig, kind: string): number {
  const relReports = path.relative(process.cwd(), config.reportsDir).replace(/\\/g, '/') || 'reports'
  const where = `${relReports}/runs/${outcome.runId}`
  if (outcome.ok) {
    console.log(`\n✔ All scenarios passed (${where}).`)
    return 0
  }
  return fail(
    `Scenarios failed or did not run (${where}). Run \`android-e2e report\` to list failures${kind === 'run' ? '' : ' of the latest full run'}.`,
  )
}

async function runCommand(config: ResolvedE2EConfig, args: CliArgs): Promise<number> {
  if (!args.skipStatic && !staticChecks(config)) {
    return fail('Static checks failed (see above); nothing was run against the device.')
  }
  if (args.staticOnly) {
    console.log('\n✔ Static checks passed.')
    return 0
  }
  const failures = preflight(config, {
    slots: args.slots,
    startEmulators: startsEmulators(config, args.slots, args),
    buildApk: args.buildApk,
  })
  if (failures.length > 0) {
    console.error('\nCannot start the end-to-end run:')
    for (const { title, fix } of failures) console.error(`  ✖ ${title}\n    → ${fix}`)
    return fail('Fix the above and run again (`--static-only` runs just the device-free checks).')
  }
  if (args.buildApk && !buildApk(config)) return fail('Building the APK failed.')

  const filtered = args.feature !== undefined || args.name !== undefined
  const scenarios = planScenarios({
    rootDir: config.rootDir,
    featuresDir: config.featuresDir,
    filter: { feature: args.feature, name: args.name },
    excludeTags: config.excludeTags,
    tagFilter: config.formFactor.tagFilter,
  })
  if (scenarios.length === 0) return fail('No scenario matches the --feature / --name filter.')
  return finish(
    await executeRun({
      config,
      kind: filtered ? 'partial' : 'full',
      scenarios,
      slots: args.slots,
      startAvd: avdFor(config, args),
    }),
    config,
    'run',
  )
}

function reportCommand(config: ResolvedE2EConfig): number {
  const full = latestFull(config.reportsDir, config.formFactorName, config.defaultFormFactor)
  if (!full) return fail(`There is no full ${config.formFactorName} run yet; run \`android-e2e run\` first.`)
  console.log(formatReport(full, retryRuns(config.reportsDir, config.formFactorName, config.defaultFormFactor)))
  return 0
}

async function retryCommand(config: ResolvedE2EConfig, args: CliArgs): Promise<number> {
  const source = args.from
    ? loadRun(config.reportsDir, args.from)
    : latestFull(config.reportsDir, config.formFactorName, config.defaultFormFactor)
  if (!source) return fail(`There is no full ${config.formFactorName} run yet to take failures from; run \`android-e2e run\` first.`)
  const sourceFormFactor = formFactorOf(source, config.defaultFormFactor)
  if (sourceFormFactor !== config.formFactorName) {
    return fail(`${source.id} tested the ${sourceFormFactor} app; retry it with --form-factor ${sourceFormFactor}.`)
  }
  const failures = failuresOf(source)
  const [target] = args.positionals
  if (!args.all && target === undefined) return fail('Say what to retry: a number from the report, a scenario name, or --all.')
  const chosen = args.all ? failures : selectFailures(failures, target)
  if (chosen.length === 0) return fail('The run has no failures to retry.')

  const planned = planScenarios({
    rootDir: config.rootDir,
    featuresDir: config.featuresDir,
    excludeTags: config.excludeTags,
    tagFilter: config.formFactor.tagFilter,
  })
  const scenarios: PlannedScenario[] = chosen.map((failure) => {
    const current = planned.find((p) => p.uri === failure.uri && p.name === failure.name)
    if (!current) throw new Error(`"${failure.name}" is not in ${failure.uri} any more`)
    return current
  })
  const attempts = new Map(chosen.map((failure) => [`${failure.uri}::${failure.name}`, failure.attempt + 1]))
  const slots = Math.min(args.slots, scenarios.length)
  const kind: RunKind = 'retry'
  return finish(
    await executeRun({
      config,
      kind,
      scenarios,
      slots,
      startAvd: avdFor(config, args, slots),
      attemptOf: (s) => attempts.get(`${s.uri}::${s.name}`) ?? 2,
    }),
    config,
    'retry',
  )
}

async function emulatorsCommand(config: ResolvedE2EConfig, args: CliArgs): Promise<number> {
  const [action, count] = args.positionals
  const total = Number(count ?? args.slots)
  if ((action !== 'start' && action !== 'stop') || !Number.isInteger(total) || total < 1) {
    return fail('Usage: android-e2e emulators start|stop <count>')
  }
  const udids = emulatorSerials(total)
  if (action === 'stop') {
    const inUse = udids.filter((udid) => isDeviceInUse(udid))
    if (inUse.length > 0) return fail(`An end-to-end run is using ${inUse.join(', ')}; nothing was stopped.`)
    for (const udid of udids) await stopEmulator(udid)
  } else {
    for (const [i, udid] of udids.entries()) {
      await startEmulator(config.avd, udid, path.join(config.reportsDir, `emulator-${i}.log`))
    }
  }
  console.log(`${action === 'start' ? 'Started' : 'Stopped'}: ${udids.join(', ')}`)
  return 0
}

function setupAppiumCommand(config: ResolvedE2EConfig): number {
  const appiumEntry = resolveAppiumEntry(config.rootDir)
  console.log(`Installing Appium uiautomator2 driver into ${config.appiumHome}`)
  const res = spawnSync(process.execPath, [appiumEntry, 'driver', 'install', 'uiautomator2'], {
    cwd: config.rootDir,
    env: { ...process.env, APPIUM_HOME: config.appiumHome },
    stdio: 'inherit',
  })
  return res.status ?? 1
}

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2)
  if (!command || command === '--help' || command === '-h') {
    console.log('Usage: android-e2e <run|report|retry|emulators|dry-run|setup:appium> [options]')
    return 0
  }
  const args = parseCli(rest)
  const config = await loadConfig({ configPath: args.config, formFactor: args.formFactor })
  switch (command) {
    case 'run':
      return runCommand(config, args)
    case 'report':
      return reportCommand(config)
    case 'retry':
      return retryCommand(config, args)
    case 'emulators':
      return emulatorsCommand(config, args)
    case 'dry-run':
      return runDryRun(config) ? 0 : 1
    case 'setup:appium':
      return setupAppiumCommand(config)
    default:
      return fail('Unknown command. Usage: android-e2e <run|report|retry|emulators|dry-run|setup:appium>')
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`\n✖ ${error instanceof Error ? error.message : error}`)
    process.exit(1)
  },
)
