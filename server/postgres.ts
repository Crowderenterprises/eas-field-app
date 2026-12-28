import type { StoreData } from '../shared/types.ts'

export type Db = {
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>
  end(): Promise<void>
}

const MIGRATIONS: { id: string; sql: string }[] = [
  {
    id: '001_app_document',
    sql: `
CREATE TABLE IF NOT EXISTS app_document (
  id text PRIMARY KEY,
  document jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
)`,
  },
  {
    id: '002_document_version',
    sql: `ALTER TABLE app_document ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1`,
  },
]

const SELECT_SQL = 'SELECT document, version FROM app_document WHERE id = $1'
const VERSION_SQL = 'SELECT version FROM app_document WHERE id = $1'
const LOCK_SQL = 'SELECT document, version FROM app_document WHERE id = $1 FOR UPDATE'
const LOCK_VERSION_SQL = 'SELECT version FROM app_document WHERE id = $1 FOR UPDATE'
const LOCKED_DOCUMENT_SQL = 'SELECT document FROM app_document WHERE id = $1'
const UPSERT_SQL = `
INSERT INTO app_document (id, document, version, updated_at)
VALUES ($1, $2::jsonb, 1, now())
ON CONFLICT (id) DO UPDATE SET document = EXCLUDED.document, version = app_document.version + 1, updated_at = now()`

export function sanitizeDbError(error: unknown): Error {
  const message = error instanceof Error ? error.message : 'Database error'
  return new Error(`Could not use the database. ${message.replace(/postgres(?:ql)?:\/\/\S+/gi, 'postgres://redacted')}`)
}

const migratedDbs = new WeakSet<Db>()

export async function migrate(db: Db): Promise<string[]> {
  if (migratedDbs.has(db)) return []
  await db.query(`
CREATE TABLE IF NOT EXISTS schema_migrations (
  id text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
)`)
  const applied: string[] = []
  for (const migration of MIGRATIONS) {
    const seen = await db.query('SELECT id FROM schema_migrations WHERE id = $1', [migration.id])
    if (seen.rows.length > 0) continue
    await db.query(migration.sql)
    await db.query('INSERT INTO schema_migrations (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', [migration.id])
    applied.push(migration.id)
  }
  migratedDbs.add(db)
  return applied
}

export async function readAppVersion(db: Db): Promise<number | null> {
  await migrate(db)
  const result = await db.query(VERSION_SQL, ['live'])
  const row = result.rows[0]
  return row ? Number(row.version ?? 1) : null
}

export async function readAppDocument(db: Db): Promise<StoreData | null> {
  const record = await readAppRecord(db)
  return record?.document ?? null
}

export async function readAppRecord(db: Db): Promise<{ document: StoreData; version: number } | null> {
  await migrate(db)
  const result = await db.query(SELECT_SQL, ['live'])
  const row = result.rows[0]
  if (!row?.document) return null
  return { document: row.document as StoreData, version: Number(row.version ?? 1) }
}

export async function writeAppDocument(db: Db, data: StoreData): Promise<void> {
  await migrate(db)
  await db.query(UPSERT_SQL, ['live', JSON.stringify(data)])
}

const VERSIONED_UPDATE_SQL = `
UPDATE app_document
SET document = $2::jsonb, version = version + 1, updated_at = now()
WHERE id = $1 AND version = $3`

/** Write only when the stored version still matches. A stale copy cannot replace a newer assignment. */
export async function writeAppDocumentIfVersion(db: Db, data: StoreData, expectedVersion: number): Promise<number> {
  await migrate(db)
  const updated = await db.query(VERSIONED_UPDATE_SQL, ['live', JSON.stringify(data), expectedVersion])
  if ((updated.rowCount ?? 0) < 1) throw new Error('The saved copy is out of date. Reload and try again.')
  return expectedVersion + 1
}

/**
 * Lock the live row and hand its document to fn.
 * When the caller passes the copy it already holds (cached) and the locked row still has that
 * version, the full document is not downloaded again: only the version number crosses the network.
 * The cached copy is used as given, so the caller passes a copy it is safe to change.
 */
export async function withLockedDocument<T>(
  db: Db,
  fn: (current: StoreData | null) => Promise<{ data: StoreData; result: T }> | { data: StoreData; result: T },
  cached?: { document: StoreData; version: number } | null,
): Promise<T> {
  await migrate(db)
  await db.query('BEGIN')
  try {
    let current: StoreData | null
    let version: number
    if (cached && cached.version > 0) {
      const locked = await db.query(LOCK_VERSION_SQL, ['live'])
      if (!locked.rows[0]) {
        current = null
        version = 0
      } else {
        version = Number(locked.rows[0].version ?? 0)
        if (version === cached.version) {
          current = cached.document
        } else {
          const full = await db.query(LOCKED_DOCUMENT_SQL, ['live'])
          current = (full.rows[0]?.document as StoreData | undefined) ?? null
        }
      }
    } else {
      const locked = await db.query(LOCK_SQL, ['live'])
      current = (locked.rows[0]?.document as StoreData | undefined) ?? null
      version = Number(locked.rows[0]?.version ?? 0)
    }
    const beforeJson = current ? JSON.stringify(current) : null
    const next = await fn(current)
    const afterJson = JSON.stringify(next.data)
    if (!current) {
      await db.query(UPSERT_SQL, ['live', afterJson])
    } else if (afterJson !== beforeJson) {
      const updated = await db.query(VERSIONED_UPDATE_SQL, ['live', afterJson, version])
      if ((updated.rowCount ?? 0) < 1) throw new Error('The saved copy is out of date. Reload and try again.')
    }
    await db.query('COMMIT')
    return next.result
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined)
    throw error
  }
}

export async function openDatabase(connectionString: string): Promise<Db> {
  const { default: pg } = await import('pg')
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 8000 })
  try {
    await client.connect()
  } catch (error) {
    throw sanitizeDbError(error)
  }
  return {
    query: (sql, params) => client.query(sql, params),
    end: () => client.end(),
  }
}
