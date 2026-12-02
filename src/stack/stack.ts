import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const DEFAULT_COMPOSE_TIMEOUT_MS = 15 * 60_000

export interface StackSpec {
  composeFile: string
  project: string
  cwd?: string
  /** Profiles passed on start/build (default: none). */
  startProfiles?: string[]
  /** Profiles passed on stop/logs (default: `startProfiles`). */
  profiles?: string[]
  /** Extra environment variables (e.g. host ports) passed to `docker compose`. */
  ports?: Record<string, string>
  timeoutMs?: number
}

export interface Stack {
  build(options?: { profiles?: string[] }): Promise<void>
  start(options?: { profiles?: string[]; build?: boolean }): Promise<void>
  stop(): Promise<void>
  exec(service: string, ...command: string[]): Promise<void>
  logs(): Promise<string>
}

function profileFlags(profiles: string[]): string[] {
  return profiles.flatMap((profile) => ['--profile', profile])
}

export function createStack(spec: StackSpec): Stack {
  const cwd = spec.cwd ?? path.dirname(spec.composeFile)
  const base = ['compose', '-p', spec.project, '-f', spec.composeFile]
  const startProfiles = spec.startProfiles ?? []
  const allProfiles = spec.profiles ?? startProfiles
  const options = {
    cwd,
    timeout: spec.timeoutMs ?? DEFAULT_COMPOSE_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, ...(spec.ports ?? {}) },
  }

  async function compose(...args: string[]): Promise<void> {
    const { stdout, stderr } = await run('docker', [...base, ...args], options)
    if (process.env.E2E_VERBOSE) process.stdout.write(stdout + stderr)
  }

  return {
    build: ({ profiles } = {}) => compose(...profileFlags(profiles ?? startProfiles), 'build'),
    start: ({ profiles, build } = {}) =>
      compose(
        ...profileFlags(profiles ?? startProfiles),
        'up',
        build === false ? '--no-build' : '--build',
        '-d',
        '--wait',
      ),
    stop: () => compose(...profileFlags(allProfiles), 'down', '-v'),
    exec: (service, ...command) => compose('exec', '-T', service, ...command),
    async logs() {
      const { stdout, stderr } = await run(
        'docker',
        [...base, ...profileFlags(allProfiles), 'logs', '--no-color', '--tail', '200'],
        options,
      )
      return stdout + stderr
    },
  }
}

/** Fails fast with a clear message when `E2E_SKIP_STACK=1` is set and the target service does not answer. */
export async function requireRunningService(url: string, label = 'service'): Promise<void> {
  try {
    await fetch(url)
  } catch (error) {
    throw new Error(`E2E_SKIP_STACK=1 is set but ${label} does not answer at ${url} (${error}). Unset it or start the stack first.`)
  }
}
