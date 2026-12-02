import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { tsImport } from 'tsx/esm/api'
import type {
  E2EConfig,
  FormFactorConfig,
  ResolvedE2EConfig,
  ResolvedFormFactor,
  ResolvedStackConfig,
} from './types.js'

const DEFAULT_CONFIG_FILES = ['e2e.config.ts', 'e2e.config.mts', 'e2e.config.mjs', 'e2e.config.js']

const DEFAULT_WAIT_MS = 20_000
const DEFAULT_STEP_MS = 90_000
const DEFAULT_SCENARIO_MS = 25 * 60_000
const DEFAULT_TRIES = 3

let activeConfig: ResolvedE2EConfig | undefined

export function setRuntimeConfig(config: ResolvedE2EConfig | undefined): void {
  activeConfig = config
}

export function getRuntimeConfig(): ResolvedE2EConfig | undefined {
  return activeConfig
}

export function findConfigFile(cwd: string = process.cwd(), explicit?: string): string {
  const candidate = explicit ?? process.env.E2E_CONFIG
  if (candidate) {
    const resolved = path.resolve(cwd, candidate)
    if (!fs.existsSync(resolved)) throw new Error(`E2E config file not found: ${resolved}`)
    return resolved
  }
  for (const name of DEFAULT_CONFIG_FILES) {
    const resolved = path.join(cwd, name)
    if (fs.existsSync(resolved)) return resolved
  }
  throw new Error(`No e2e.config.{ts,mts,mjs,js} found in ${cwd}. Pass --config <path> or set E2E_CONFIG.`)
}

function resolveApkResolver(rootDir: string, formFactor: FormFactorConfig, env: NodeJS.ProcessEnv): () => string {
  return () => {
    if (env.E2E_APK) return path.resolve(rootDir, env.E2E_APK)
    const raw = typeof formFactor.apk === 'function' ? formFactor.apk() : formFactor.apk
    return path.resolve(rootDir, raw)
  }
}

export function resolveConfig(
  raw: E2EConfig,
  options: { configPath: string; formFactor?: string; env?: NodeJS.ProcessEnv },
): ResolvedE2EConfig {
  const env = options.env ?? process.env
  const configDir = path.dirname(options.configPath)
  const rootDir = raw.rootDir ? path.resolve(configDir, raw.rootDir) : configDir

  const formFactorKeys = Object.keys(raw.formFactors)
  if (formFactorKeys.length === 0) throw new Error(`${options.configPath}: formFactors must define at least one entry`)
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) {
    throw new Error(`${options.configPath}: steps must list at least one glob/file`)
  }

  const defaultFormFactor = raw.defaultFormFactor ?? formFactorKeys[0]
  if (!raw.formFactors[defaultFormFactor]) {
    throw new Error(`${options.configPath}: defaultFormFactor "${defaultFormFactor}" is not in formFactors (${formFactorKeys.join(', ')})`)
  }

  const formFactorName = options.formFactor ?? env.E2E_FORM_FACTOR ?? defaultFormFactor
  const resolvedFormFactors: Record<string, ResolvedFormFactor> = {}
  for (const [name, ff] of Object.entries(raw.formFactors)) {
    resolvedFormFactors[name] = {
      ...ff,
      name,
      resolveApkPath: resolveApkResolver(rootDir, ff, env),
    }
  }
  const formFactor = resolvedFormFactors[formFactorName]
  if (!formFactor) {
    throw new Error(`Unknown form factor "${formFactorName}". Available: ${formFactorKeys.join(', ')}`)
  }

  const featuresDir = path.resolve(rootDir, raw.featuresDir ?? './features')
  const featuresDirRelative = (path.relative(rootDir, featuresDir) || '.').replace(/\\/g, '/')
  const reportsDir = path.resolve(rootDir, raw.reportsDir ?? './reports')
  const appiumHome = env.APPIUM_HOME ? path.resolve(rootDir, env.APPIUM_HOME) : path.resolve(rootDir, raw.appiumHome ?? './.appium')

  const ports: Record<string, number> = {}
  const urls: Record<string, string> = {}
  let resolvedStack: ResolvedStackConfig | undefined
  if (raw.stack) {
    const startProfiles = raw.stack.startProfiles ?? []
    const profiles = raw.stack.profiles ?? startProfiles
    resolvedStack = {
      ...raw.stack,
      composeFile: path.resolve(rootDir, raw.stack.composeFile),
      buildBeforeSlots: raw.stack.buildBeforeSlots ?? true,
      startProfiles,
      profiles,
    }
    for (const [key, spec] of Object.entries(resolvedStack.ports)) {
      const port = Number(env[spec.envVar] ?? spec.basePort)
      ports[key] = port
      if (spec.urlEnvVar) {
        urls[key] = env[spec.urlEnvVar] ?? `http://localhost:${port}`
      }
    }
  }

  const config: ResolvedE2EConfig = {
    configPath: options.configPath,
    rootDir,
    featuresDir,
    featuresDirRelative,
    steps: raw.steps,
    reportsDir,
    screenshotDir: path.join(reportsDir, 'screenshots'),
    appiumHome,
    defaultFormFactor,
    formFactorName,
    formFactor,
    formFactors: resolvedFormFactors,
    stack: resolvedStack,
    excludeTags: raw.excludeTags ?? ['@wip', '@skip'],
    timeouts: {
      waitMs: Number(env.E2E_WAIT_TIMEOUT_MS ?? raw.timeouts?.waitMs ?? DEFAULT_WAIT_MS),
      stepMs: Number(env.E2E_STEP_TIMEOUT_MS ?? raw.timeouts?.stepMs ?? DEFAULT_STEP_MS),
      scenarioMs: Number(env.E2E_SCENARIO_TIMEOUT_MS ?? raw.timeouts?.scenarioMs ?? DEFAULT_SCENARIO_MS),
    },
    retries: {
      triesPerScenario: raw.retries?.triesPerScenario ?? DEFAULT_TRIES,
    },
    includeDefaultStaticChecks: raw.includeDefaultStaticChecks ?? true,
    typecheck: raw.typecheck ?? true,
    staticChecks: (raw.staticChecks ?? []).map((check) => ({
      ...check,
      cwd: check.cwd ? path.resolve(rootDir, check.cwd) : rootDir,
    })),
    capabilities: raw.capabilities ?? {},
    ui: raw.ui ?? {},
    avd: env.E2E_AVD || formFactor.avd,
    udid: env.E2E_UDID || undefined,
    appiumPort: Number(env.E2E_APPIUM_PORT ?? 4723),
    systemPort: Number(env.E2E_SYSTEM_PORT ?? 8200),
    stackProject: resolvedStack ? env.E2E_COMPOSE_PROJECT ?? resolvedStack.projectName : undefined,
    ports,
    urls,
    skipStack: env.E2E_SKIP_STACK === '1',
    keepStack: env.E2E_KEEP_STACK === '1',
    resultFile: env.E2E_RESULT_FILE || undefined,
    slot: Number(env.E2E_SLOT ?? 0),
    attempt: Number(env.E2E_ATTEMPT ?? 1),
  }
  return config
}

async function importConfigModule(filePath: string): Promise<E2EConfig> {
  const url = pathToFileURL(filePath).href
  const mod = (filePath.endsWith('.ts') || filePath.endsWith('.mts'))
    ? ((await tsImport(url, import.meta.url)) as { default?: E2EConfig })
    : ((await import(url)) as { default?: E2EConfig })
  const loaded = mod.default
  if (!loaded || typeof loaded !== 'object') {
    throw new Error(`${filePath}: config file must export default defineConfig({ ... })`)
  }
  return loaded
}

export async function loadConfig(options: {
  cwd?: string
  configPath?: string
  formFactor?: string
  env?: NodeJS.ProcessEnv
} = {}): Promise<ResolvedE2EConfig> {
  const cwd = options.cwd ?? process.cwd()
  const configPath = findConfigFile(cwd, options.configPath)
  const raw = await importConfigModule(configPath)
  const resolved = resolveConfig(raw, { configPath, formFactor: options.formFactor, env: options.env })
  setRuntimeConfig(resolved)
  return resolved
}
