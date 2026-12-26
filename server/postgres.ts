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
const LOCK_SQL = 'SELECT document, version FROM app_document WHERE id = $1 FOR UPDATE'
const UPSERT_SQL = `
INSERT INTO app_document (id, document, version, updated_at)
VALUES ($1, $2::jsonb, 1, now())
ON CONFLICT (id) DO UPDATE SET document = EXCLUDED.document, version = app_document.version + 1, updated_at = now()`

export function sanitizeDbError(error: unknown): Error {
  const message = error instanceof Error ? error.message : 'Database error'
  return new Error(`Could not use the database. ${message.replace(/postgres(?:ql)?:\/\/\S+/gi, 'postgres://redacted')}`)
}

export async function migrate(db: Db): Promise<string[]> {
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
  return applied
}

export async function readAppDocument(db: Db): Promise<StoreData | null> {
  await migrate(db)
  const result = await db.query(SELECT_SQL, ['live'])
  return (result.rows[0]?.document as StoreData | undefined) ?? null
}

export async function writeAppDocument(db: Db, data: StoreData): Promise<void> {
  await migrate(db)
  await db.query(UPSERT_SQL, ['live', JSON.stringify(data)])
}

export async function withLockedDocument<T>(
  db: Db,
  fn: (current: StoreData | null) => Promise<{ data: StoreData; result: T }> | { data: StoreData; result: T },
): Promise<T> {
  await migrate(db)
  await db.query('BEGIN')
  try {
    const locked = await db.query(LOCK_SQL, ['live'])
    const current = (locked.rows[0]?.document as StoreData | undefined) ?? null
    const next = await fn(current)
    await db.query(UPSERT_SQL, ['live', JSON.stringify(next.data)])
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
