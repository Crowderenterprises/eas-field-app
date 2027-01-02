import { mkdirSync, rmSync, statSync } from 'node:fs'

const LOCK = '/tmp/eas-golive-db.lock'

/** These tests share one Postgres database and drop its tables, so they take turns. */
export async function withGoliveDbLock<T>(run: () => Promise<T>): Promise<T> {
  const started = Date.now()
  for (;;) {
    try {
      mkdirSync(LOCK)
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      try {
        if (Date.now() - statSync(LOCK).mtimeMs > 120_000) rmSync(LOCK, { recursive: true, force: true })
      } catch {
        // The other test released the lock.
      }
      if (Date.now() - started > 90_000) throw new Error('Timed out waiting for the go-live database.')
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
  }
  try {
    return await run()
  } finally {
    rmSync(LOCK, { recursive: true, force: true })
  }
}
