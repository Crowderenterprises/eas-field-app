/** How often the HighLevel appointment pull runs while the server is awake. */
export const DEFAULT_PULL_INTERVAL_SECONDS = 120

/** Office open and Refresh may start a pull at most this often. */
export const OFFICE_PULL_MIN_GAP_MS = 60_000

/** After a 429 that survives the request retries, wait before the next pull. */
export const PULL_BACKOFF_MS = 60_000

export function pullBackoffMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.HL_PULL_BACKOFF_MS ?? PULL_BACKOFF_MS)
  return Number.isFinite(raw) && raw >= 0 ? raw : PULL_BACKOFF_MS
}

export function pullIntervalSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const seconds = Number(env.HL_PULL_INTERVAL_SECONDS)
  if (Number.isFinite(seconds) && seconds > 0) return seconds
  return DEFAULT_PULL_INTERVAL_SECONDS
}

export function pullIntervalMs(env: NodeJS.ProcessEnv = process.env): number {
  return pullIntervalSeconds(env) * 1000
}
