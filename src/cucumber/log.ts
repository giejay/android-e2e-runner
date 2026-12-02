const enabled = process.env.E2E_QUIET !== '1'
const startedAt = Date.now()

export function log(message: string): void {
  if (!enabled) return
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1).padStart(6)
  console.log(`[e2e ${elapsed}s] ${message}`)
}
