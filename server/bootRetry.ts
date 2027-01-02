/** A boot write lost the version check because another instance saved first. */
export function isStaleCopy(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return message.includes('The saved copy is out of date')
}

export function bootRetryWaitMs(attempt: number, env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.BOOT_RETRY_BASE_MS ?? 80)
  const base = Number.isFinite(raw) && raw >= 0 ? raw : 80
  return Math.min(base * 2 ** Math.max(0, attempt - 1), 800)
}

export function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Re-read and try the boot write again when the saved copy moved under us. */
export async function retryOnStaleCopy<T>(
  run: () => Promise<T>,
  reload: () => Promise<void>,
  options: { attempts?: number; waitMs?: (attempt: number) => number } = {},
): Promise<T> {
  const attempts = options.attempts ?? 4
  let last: unknown
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await run()
    } catch (error) {
      last = error
      if (!isStaleCopy(error) || attempt === attempts) throw error
      await sleep(options.waitMs?.(attempt) ?? bootRetryWaitMs(attempt))
      await reload()
    }
  }
  throw last
}
