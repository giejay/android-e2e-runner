import fs from 'node:fs'
import path from 'node:path'

export type InputMode = 'dpad' | 'touch'

export interface TagFilter {
  include?: string[]
  exclude?: string[]
}

export interface BuildCommand {
  /** Executable or wrapper path resolved relative to `cwd ?? config.rootDir`. */
  command: string | ((windows: boolean) => string)
  args: string[]
  cwd?: string
  env?: Record<string, string>
}

export interface FormFactorConfig {
  /** Default AVD to start when `--start-emulators` or auto-boot runs (overridable by `E2E_AVD`). */
  avd: string
  inputMode: InputMode
  appPackage: string
  appActivity: string
  /** APK file path (relative to `rootDir`) or resolver invoked lazily after `--build-apk`. */
  apk: string | (() => string)
  /** Optional APK build step triggered by `--build-apk`. */
  build?: BuildCommand
  /** Tag filter specific to this form factor (for example `{ exclude: ['@phone'] }` vs `{ include: ['@phone'] }`). */
  tagFilter?: TagFilter
}

export interface PortSpec {
  /** Environment variable passed to Docker Compose and the WDIO test process (e.g. `E2E_BACKEND_PORT`). */
  envVar: string
  /** Optional URL environment variable set to `http://localhost:<port>` (e.g. `E2E_BACKEND_URL`). */
  urlEnvVar?: string
  /** Base host port; slot `i` binds `basePort + i`. */
  basePort: number
  /** Optional device port mapped via `adb reverse tcp:<deviceReversePort> tcp:<hostPort>`. */
  deviceReversePort?: number
}

export interface SlotReadyContext {
  index: number
  udid: string
  project?: string
  ports: Record<string, number>
  urls: Record<string, string>
}

export interface StackConfig {
  composeFile: string
  projectName: string
  /** Compose profiles always included on teardown/logs (defaults to `startProfiles`). */
  profiles?: string[]
  /** Compose profiles enabled when starting/building Android stacks (optional). */
  startProfiles?: string[]
  /** Build compose images once before starting parallel slots (default: `true`). */
  buildBeforeSlots?: boolean
  ports: Record<string, PortSpec>
  /** Checked when `E2E_SKIP_STACK=1`. */
  healthcheckUrl?: (ports: Record<string, number>) => string
  /** Optional hook run once per slot after stack + emulator + port reverse + Appium are ready. */
  onSlotReady?: (ctx: SlotReadyContext) => Promise<void>
}

export interface StaticCheck {
  label: string
  command: string
  args: string[]
  cwd?: string
  env?: Record<string, string>
}

export interface TimeoutsConfig {
  waitMs?: number
  stepMs?: number
  scenarioMs?: number
}

export interface RetriesConfig {
  triesPerScenario?: number
}

export interface UiHooksConfig {
  /** Optional predicate identifying full-screen elements that should act as real focus stops in `moveFocusTo`. */
  isRootFocusStop?: (focusedSelector: string) => Promise<boolean>
}

export interface E2EConfig {
  /** Base folder for relative paths (defaults to directory of `e2e.config.*`). */
  rootDir?: string
  /** Feature files folder relative to `rootDir` (default: `'./features'`). */
  featuresDir?: string
  /** Cucumber step and support globs relative to `rootDir`. */
  steps: string[]
  /** Reports and screenshots output folder relative to `rootDir` (default: `'./reports'`). */
  reportsDir?: string
  /** Local Appium drivers folder relative to `rootDir` (default: `'./.appium'`). */
  appiumHome?: string
  /** Default form factor key when `--form-factor` / `E2E_FORM_FACTOR` is unset (defaults to first key). */
  defaultFormFactor?: string
  formFactors: Record<string, FormFactorConfig>
  stack?: StackConfig
  /** Tags excluded from all runs (default: `['@wip', '@skip']`). */
  excludeTags?: string[]
  timeouts?: TimeoutsConfig
  retries?: RetriesConfig
  /** Run built-in static checks (`tsc --noEmit` if tsconfig exists, `cucumber-js --dry-run`, `docker compose config -q`) (default: `true`). */
  includeDefaultStaticChecks?: boolean
  /** Disable auto `tsc --noEmit` inside default static checks if the project checks types differently. */
  typecheck?: boolean
  staticChecks?: StaticCheck[]
  /** Extra UiAutomator2 capabilities merged into WDIO session capabilities. */
  capabilities?: Record<string, unknown>
  ui?: UiHooksConfig
}

export interface ResolvedFormFactor extends FormFactorConfig {
  name: string
  resolveApkPath: () => string
}

export interface ResolvedStackConfig extends Omit<StackConfig, 'composeFile'> {
  composeFile: string
  buildBeforeSlots: boolean
  profiles: string[]
  startProfiles: string[]
}

export interface ResolvedE2EConfig {
  configPath: string
  rootDir: string
  featuresDir: string
  featuresDirRelative: string
  steps: string[]
  reportsDir: string
  screenshotDir: string
  appiumHome: string
  defaultFormFactor: string
  formFactorName: string
  formFactor: ResolvedFormFactor
  formFactors: Record<string, ResolvedFormFactor>
  stack?: ResolvedStackConfig
  excludeTags: string[]
  timeouts: Required<TimeoutsConfig>
  retries: Required<RetriesConfig>
  includeDefaultStaticChecks: boolean
  typecheck: boolean
  staticChecks: StaticCheck[]
  capabilities: Record<string, unknown>
  ui: UiHooksConfig
  // Runtime slot/env bindings
  avd: string
  udid?: string
  appiumPort: number
  systemPort: number
  stackProject?: string
  ports: Record<string, number>
  urls: Record<string, string>
  skipStack: boolean
  keepStack: boolean
  resultFile?: string
  slot: number
  attempt: number
}

export function defineConfig(config: E2EConfig): E2EConfig {
  return config
}

/** Picks the newest matching APK in `dir`, or returns a descriptive placeholder path if none exists yet. */
export function findNewestApk(dir: string, pattern: RegExp, fallbackName = 'app-e2e.apk'): string {
  const entries = fs.existsSync(dir) ? fs.readdirSync(dir).filter((file) => pattern.test(file)) : []
  const newest = entries
    .map((file) => ({ file, mtime: fs.statSync(path.join(dir, file)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)[0]
  return path.join(dir, newest?.file ?? fallbackName)
}
