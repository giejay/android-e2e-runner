import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import type { ResolvedE2EConfig } from '../config/types.js'
import { readResult, shortError, type ScenarioResult } from '../cucumber/results.js'
import type { PlannedScenario } from './plan.js'
import { killTree } from './processes.js'
import { scenarioFileStem } from './runs.js'
import { slotEnv, type SlotSpec } from './slot.js'

const LOG_TAIL_LINES = 40
const PROGRESS_MARK = '[e2e '
const pkgRequire = createRequire(import.meta.url)

export function resolveWdioBin(cwd: string): string {
  const resolveFrom = (req: NodeJS.Require) =>
    path.resolve(path.dirname(req.resolve('@wdio/cli')), '..', 'bin', 'wdio.js')
  try {
    return resolveFrom(createRequire(path.join(cwd, 'package.json')))
  } catch {
    return resolveFrom(pkgRequire)
  }
}

function resolveWdioConf(): string {
  const pkgRoot = path.resolve(import.meta.dirname, '..')
  const jsConf = path.join(pkgRoot, 'wdio.conf.js')
  if (fs.existsSync(jsConf)) return jsConf
  return path.join(pkgRoot, 'wdio.conf.ts')
}

export interface RunOneContext {
  config: ResolvedE2EConfig
  logsDir: string
  resultsDir: string
  attempt: number
  timeoutMs?: number
  deviceAlive(udid: string): boolean
}

export class SlotLostError extends Error {}

function tail(file: string): string {
  if (!fs.existsSync(file)) return '(no log)'
  return fs.readFileSync(file, 'utf8').split('\n').slice(-LOG_TAIL_LINES).join('\n')
}

function runWdio(
  scenario: PlannedScenario,
  cwd: string,
  env: Record<string, string>,
  logFile: string,
  timeoutMs: number,
  echo: string | undefined,
): Promise<number | null> {
  const wdioBin = resolveWdioBin(cwd)
  const wdioConf = resolveWdioConf()
  const existingNodeOpts = env.NODE_OPTIONS ?? process.env.NODE_OPTIONS ?? ''
  const nodeOptions = existingNodeOpts.includes('tsx')
    ? existingNodeOpts
    : [existingNodeOpts, '--import=tsx'].filter(Boolean).join(' ')
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [wdioBin, 'run', wdioConf, '--spec', `${scenario.uri}:${scenario.line}`], {
      cwd,
      env: { ...process.env, ...env, NODE_OPTIONS: nodeOptions },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const log = fs.createWriteStream(logFile)
    let pending = ''
    const relay = (chunk: Buffer) => {
      log.write(chunk)
      if (!echo) return
      const lines = (pending + chunk.toString('utf8')).split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) if (line.includes(PROGRESS_MARK)) console.log(`${echo} ${line.trim()}`)
    }
    child.stdout.on('data', relay)
    child.stderr.on('data', relay)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      killTree(child)
    }, timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      log.end(() => reject(error))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      log.end(() => resolve(timedOut ? null : code))
    })
  })
}

export async function runScenario(slot: SlotSpec, scenario: PlannedScenario, context: RunOneContext): Promise<ScenarioResult> {
  const stem = `${scenarioFileStem(scenario)}-try${context.attempt}`
  const logFile = path.join(context.logsDir, `${stem}.log`)
  const resultFile = path.join(context.resultsDir, `${stem}.json`)
  fs.rmSync(resultFile, { force: true })
  const startedAt = Date.now()
  const echo = context.attempt > 1 ? `  [slot ${slot.index}] [try ${context.attempt}]` : undefined
  const env = slotEnv(slot, {
    resultFile,
    attempt: context.attempt,
    configPath: context.config.configPath,
    formFactor: context.config.formFactorName,
  })
  const timeoutMs = context.timeoutMs ?? context.config.timeouts.scenarioMs
  const exitCode = await runWdio(scenario, context.config.rootDir, env, logFile, timeoutMs, echo)

  const written = readResult(resultFile)
  if (written) return written
  if (!context.deviceAlive(slot.udid)) throw new SlotLostError(`${slot.udid} is gone`)
  const why = exitCode === null ? 'timed out' : `exited with ${exitCode} before the scenario finished`
  return {
    name: scenario.name,
    status: 'error',
    durationMs: Date.now() - startedAt,
    error: shortError(`wdio ${why}. Last log lines:\n${tail(logFile)}`),
    slot: slot.index,
    attempt: context.attempt,
  }
}
