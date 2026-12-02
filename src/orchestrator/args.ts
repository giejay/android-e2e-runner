import { parseArgs } from 'node:util'

export const OPTIONS = {
  slots: { type: 'string' },
  feature: { type: 'string' },
  name: { type: 'string' },
  'form-factor': { type: 'string' },
  config: { type: 'string' },
  'start-emulators': { type: 'boolean' },
  'build-apk': { type: 'boolean' },
  'skip-static': { type: 'boolean' },
  'static-only': { type: 'boolean' },
  all: { type: 'boolean' },
  from: { type: 'string' },
} as const

export interface CliArgs {
  positionals: string[]
  slots: number
  feature?: string
  name?: string
  formFactor?: string
  config?: string
  startEmulators: boolean
  buildApk: boolean
  skipStatic: boolean
  staticOnly: boolean
  all: boolean
  from?: string
}

const DEFAULT_SLOTS = 1

export function parseCli(argv: string[], env: NodeJS.ProcessEnv = process.env): CliArgs {
  const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true })
  const slots = Number(values.slots ?? env.E2E_SLOTS ?? DEFAULT_SLOTS)
  if (!Number.isInteger(slots) || slots < 1) {
    throw new Error(`--slots must be a whole number of at least 1, got "${values.slots ?? env.E2E_SLOTS}"`)
  }
  return {
    positionals,
    slots,
    feature: values.feature,
    name: values.name,
    formFactor: values['form-factor'] ?? env.E2E_FORM_FACTOR,
    config: values.config ?? env.E2E_CONFIG,
    startEmulators: values['start-emulators'] ?? false,
    buildApk: values['build-apk'] ?? false,
    skipStatic: values['skip-static'] ?? false,
    staticOnly: values['static-only'] ?? false,
    all: values.all ?? false,
    from: values.from,
  }
}
