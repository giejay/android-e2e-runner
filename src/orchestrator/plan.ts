import fs from 'node:fs'
import path from 'node:path'
import { generateMessages } from '@cucumber/gherkin'
import { IdGenerator, SourceMediaType, type GherkinDocument, type Pickle } from '@cucumber/messages'
import type { TagFilter } from '../config/types.js'

export interface PlannedScenario {
  /** Feature file relative to `rootDir`, with forward slashes. */
  uri: string
  /** Scenario (or Examples row) line number selected via `--spec file:line`. */
  line: number
  feature: string
  name: string
}

export interface PlanFilter {
  feature?: string
  name?: string
}

export const DEFAULT_EXCLUDED_TAGS = ['@wip', '@skip']

function lineById(document: GherkinDocument): Map<string, number> {
  const lines = new Map<string, number>()
  for (const child of document.feature?.children ?? []) {
    const scenarios = child.scenario ? [child.scenario] : (child.rule?.children ?? []).flatMap((c) => (c.scenario ? [c.scenario] : []))
    for (const scenario of scenarios) {
      lines.set(scenario.id, scenario.location.line)
      for (const examples of scenario.examples) {
        for (const row of examples.tableBody) lines.set(row.id, row.location.line)
      }
    }
  }
  return lines
}

function matchesTags(tagNames: string[], excludeSet: Set<string>, tagFilter?: TagFilter): boolean {
  if (tagNames.some((tag) => excludeSet.has(tag))) return false
  if (tagFilter?.exclude?.some((tag) => tagNames.includes(tag))) return false
  if (tagFilter?.include && tagFilter.include.length > 0) {
    if (!tagFilter.include.some((tag) => tagNames.includes(tag))) return false
  }
  return true
}

export function scenariosOfSource(
  uri: string,
  source: string,
  options: { excludeTags?: string[]; tagFilter?: TagFilter } = {},
): PlannedScenario[] {
  const messages = generateMessages(source, uri, SourceMediaType.TEXT_X_CUCUMBER_GHERKIN_PLAIN, {
    includeSource: false,
    includeGherkinDocument: true,
    includePickles: true,
    newId: IdGenerator.uuid(),
  })
  const document = messages.find((m) => m.gherkinDocument)?.gherkinDocument
  if (!document) throw new Error(`${uri}: not a valid feature file`)
  const lines = lineById(document)
  const excludeSet = new Set(options.excludeTags ?? DEFAULT_EXCLUDED_TAGS)
  const pickles: Pickle[] = messages.flatMap((m) => (m.pickle ? [m.pickle] : []))

  return pickles
    .filter((pickle) => matchesTags(pickle.tags.map((t) => t.name), excludeSet, options.tagFilter))
    .map((pickle) => {
      const line = lines.get(pickle.astNodeIds[pickle.astNodeIds.length - 1])
      if (line === undefined) throw new Error(`${uri}: no line for scenario "${pickle.name}"`)
      return { uri, line, feature: document.feature?.name ?? uri, name: pickle.name }
    })
}

export function matchesFilter(scenario: PlannedScenario, filter: PlanFilter): boolean {
  const feature = filter.feature?.toLowerCase()
  if (feature && !scenario.uri.toLowerCase().includes(feature) && !scenario.feature.toLowerCase().includes(feature)) return false
  const name = filter.name?.toLowerCase()
  return !name || scenario.name.toLowerCase().includes(name)
}

function collectFeatureFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  const files: string[] = []
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...collectFeatureFiles(full))
    else if (entry.isFile() && entry.name.endsWith('.feature')) files.push(full)
  }
  return files
}

export interface PlanOptions {
  rootDir: string
  featuresDir?: string
  filter?: PlanFilter
  excludeTags?: string[]
  tagFilter?: TagFilter
}

export function planScenarios(options: PlanOptions): PlannedScenario[] {
  const featuresDir = options.featuresDir ?? path.join(options.rootDir, 'features')
  const files = collectFeatureFiles(featuresDir)
  return files
    .flatMap((file) => {
      const uri = path.relative(options.rootDir, file).replace(/\\/g, '/')
      return scenariosOfSource(uri, fs.readFileSync(file, 'utf8'), {
        excludeTags: options.excludeTags,
        tagFilter: options.tagFilter,
      })
    })
    .filter((scenario) => matchesFilter(scenario, options.filter ?? {}))
}

export function buildWdioTagExpression(excludeTags: string[] = DEFAULT_EXCLUDED_TAGS, tagFilter?: TagFilter): string {
  const clauses: string[] = []
  if (tagFilter?.include && tagFilter.include.length > 0) {
    clauses.push(tagFilter.include.length === 1 ? tagFilter.include[0] : `(${tagFilter.include.join(' or ')})`)
  }
  const allExcluded = [...new Set([...(tagFilter?.exclude ?? []), ...excludeTags])]
  for (const tag of allExcluded) {
    clauses.push(`not ${tag}`)
  }
  return clauses.join(' and ')
}

export const scenarioKey = (scenario: Pick<PlannedScenario, 'uri' | 'name'>): string => `${scenario.uri}::${scenario.name}`
