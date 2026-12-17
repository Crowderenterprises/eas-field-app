import type { StoreData } from '../shared/types.ts'

export type Db = {
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<{ document?: StoreData }>; rowCount: number | null }>
  end(): Promise<void>
}

const CREATE_SQL = `
CREATE TABLE IF NOT EXISTS app_document (
  id text PRIMARY KEY,
  document jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
)`

const SELECT_SQL = 'SELECT document FROM app_document WHERE id = $1'
const UPSERT_SQL = `
INSERT INTO app_document (id, document, updated_at)
VALUES ($1, $2::jsonb, now())
ON CONFLICT (id) DO UPDATE SET document = EXCLUDED.document, updated_at = now()`

export function sanitizeDbError(error: unknown): Error {
  const message = error instanceof Error ? error.message : 'Database error'
  return new Error(`Could not use the database. ${message.replace(/postgres(?:ql)?:\/\/\S+/gi, 'postgres://redacted')}`)
}

export async function readAppDocument(db: Db): Promise<StoreData | null> {
  await db.query(CREATE_SQL)
  const result = await db.query(SELECT_SQL, ['live'])
  return result.rows[0]?.document ?? null
}

export async function writeAppDocument(db: Db, data: StoreData): Promise<void> {
  await db.query(CREATE_SQL)
  await db.query(UPSERT_SQL, ['live', JSON.stringify(data)])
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
