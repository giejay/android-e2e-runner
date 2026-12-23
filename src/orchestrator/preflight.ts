import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { adb, readyDevices } from '../android/adb.js'
import type { ResolvedE2EConfig } from '../config/types.js'
import { isDeviceInUse } from './claims.js'
import { chooseDevices, pinnedDevices } from './slot.js'

const IS_WINDOWS = process.platform === 'win32'
const pkgRequire = createRequire(import.meta.url)

export interface Failure {
  title: string
  fix: string
}

function runCommand(label: string, command: string, args: string[], cwd: string, extraEnv?: Record<string, string>): boolean {
  console.log(`\n▶ ${label}`)
  return (
    spawnSync(command, args, {
      cwd,
      env: { ...process.env, ...(extraEnv ?? {}) },
      stdio: 'inherit',
      shell: IS_WINDOWS,
    }).status === 0
  )
}

function runNodeScript(label: string, scriptPath: string, args: string[], cwd: string, extraEnv?: Record<string, string>): boolean {
  console.log(`\n▶ ${label}`)
  return (
    spawnSync(process.execPath, [scriptPath, ...args], {
      cwd,
      env: { ...process.env, ...(extraEnv ?? {}) },
      stdio: 'inherit',
    }).status === 0
  )
}

function succeeds(command: string, args: string[]): boolean {
  return spawnSync(command, args, { shell: IS_WINDOWS, timeout: 15_000, stdio: 'ignore' }).status === 0
}

function resolveCucumberBin(rootDir: string): string {
  try {
    const projectPkg = createRequire(path.join(rootDir, 'package.json')).resolve('@cucumber/cucumber/package.json')
    return path.join(path.dirname(projectPkg), 'bin', 'cucumber.js')
  } catch {
    const pkgPkg = pkgRequire.resolve('@cucumber/cucumber/package.json')
    return path.join(path.dirname(pkgPkg), 'bin', 'cucumber.js')
  }
}

export function runDryRun(config: ResolvedE2EConfig): boolean {
  const cucumberBin = resolveCucumberBin(config.rootDir)
  const importArgs = config.steps.flatMap((glob) => ['--import', glob])
  const nodeOptions = [process.env.NODE_OPTIONS, '--import=tsx'].filter(Boolean).join(' ')
  return runNodeScript(
    'Dry-run: every scenario step is defined',
    cucumberBin,
    ['--dry-run', ...importArgs, config.featuresDirRelative],
    config.rootDir,
    { NODE_OPTIONS: nodeOptions, E2E_CONFIG: config.configPath, E2E_CUCUMBER_RUNTIME: 'project' },
  )
}

export function staticChecks(config: ResolvedE2EConfig): boolean {
  const checks: (() => boolean)[] = []

  if (config.includeDefaultStaticChecks) {
    if (config.typecheck && fs.existsSync(path.join(config.rootDir, 'tsconfig.json'))) {
      checks.push(() => runCommand('Typecheck', 'npx', ['tsc', '--noEmit'], config.rootDir))
    }
    checks.push(() => runDryRun(config))
    if (config.stack) {
      checks.push(() =>
        runCommand('Compose file is valid', 'docker', ['compose', '-f', config.stack!.composeFile, 'config', '-q'], config.rootDir),
      )
    }
  }

  for (const check of config.staticChecks) {
    checks.push(() => runCommand(check.label, check.command, check.args, check.cwd ?? config.rootDir, check.env))
  }

  return checks.every((fn) => fn())
}

export interface PreflightOptions {
  slots: number
  startEmulators: boolean
  buildApk: boolean
}

function deviceFailure(config: ResolvedE2EConfig, slots: number): Failure | null {
  try {
    const ready = readyDevices()
    const udids = chooseDevices(slots, ready, pinnedDevices(slots), ready.filter((udid) => isDeviceInUse(udid)))
    if (config.formFactor.inputMode === 'dpad') {
      const characteristics = adb(udids[0], 'shell', 'getprop', 'ro.build.characteristics')
      if (!characteristics.includes('tv')) {
        console.warn('! The device does not report itself as a TV; this form factor expects a TV layout and D-pad.')
      }
    }
    return null
  } catch (error) {
    return {
      title: String(error instanceof Error ? error.message : error),
      fix: 'Check `adb devices` and that the serials in E2E_UDIDS are connected and free; without E2E_UDIDS the run starts the emulators itself.',
    }
  }
}

export function preflight(config: ResolvedE2EConfig, { slots, startEmulators, buildApk: building }: PreflightOptions): Failure[] {
  const failures: Failure[] = []
  if (config.stack && !config.skipStack && !succeeds('docker', ['info'])) {
    failures.push({ title: 'The Docker daemon is not running', fix: 'Start Docker (Docker Desktop on Windows/macOS) and run again.' })
  }
  if (!process.env.ANDROID_HOME && !process.env.ANDROID_SDK_ROOT) {
    failures.push({ title: 'ANDROID_HOME (or ANDROID_SDK_ROOT) is not set', fix: 'Point it at the Android SDK; Appium needs it to find adb.' })
  }
  if (!startEmulators) {
    const failure = deviceFailure(config, slots)
    if (failure) failures.push(failure)
  }
  if (!fs.existsSync(path.join(config.appiumHome, 'node_modules', 'appium-uiautomator2-driver'))) {
    failures.push({ title: 'The Appium UiAutomator2 driver is not installed', fix: 'Run `npx android-e2e setup:appium` (or `npm run setup:appium`) once.' })
  }
  const apkPath = config.formFactor.resolveApkPath()
  if (!building && !fs.existsSync(apkPath)) {
    failures.push({
      title: `The app APK was not found (${apkPath})`,
      fix: config.formFactor.build
        ? `Run with \`--build-apk\`, build the app manually, or set E2E_APK.`
        : `Build the app APK or set E2E_APK.`,
    })
  }
  return failures
}

export function gradleWrapper(windows: boolean = IS_WINDOWS): string {
  return windows ? '.\\gradlew.bat' : './gradlew'
}

export function buildApk(config: ResolvedE2EConfig): boolean {
  const build = config.formFactor.build
  if (!build) throw new Error(`Form factor "${config.formFactorName}" has no build command configured; omit --build-apk or configure formFactors.${config.formFactorName}.build.`)
  const cmd = typeof build.command === 'function' ? build.command(IS_WINDOWS) : build.command
  const cwd = build.cwd ? path.resolve(config.rootDir, build.cwd) : config.rootDir
  return runCommand(`Build the ${config.formFactorName} APK (${build.args.join(' ')})`, cmd, build.args, cwd, build.env)
}
