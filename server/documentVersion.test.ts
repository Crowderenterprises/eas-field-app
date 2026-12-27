import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { StoreData } from '../shared/types.ts'
import { writeAppDocumentIfVersion, type Db } from './postgres.ts'

function memoryDb(start: StoreData): Db & { version: number; document: StoreData } {
  const state = { version: 1, document: start }
  return {
    get version() { return state.version },
    get document() { return state.document },
    async query(sql, params = []) {
      if (sql.includes('schema_migrations') || sql.startsWith('CREATE') || sql.startsWith('ALTER') || sql.startsWith('INSERT INTO schema_migrations') || sql.startsWith('SELECT id FROM schema_migrations')) {
        return { rows: sql.startsWith('SELECT id FROM schema_migrations') ? [{ id: 'seen' }] : [], rowCount: 1 }
      }
      if (sql.includes('UPDATE app_document') && sql.includes('version = $3')) {
        const expected = Number(params[2])
        if (state.version !== expected) return { rows: [], rowCount: 0 }
        state.document = JSON.parse(String(params[1])) as StoreData
        state.version += 1
        return { rows: [], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    },
    async end() {},
  }
}

describe('stale document writes', () => {
  test('a version check keeps the newer assignment and rejects the old copy', async () => {
    const current = { jobs: [{ id: 'job_1', techId: 'tech_marcus' }] } as unknown as StoreData
    const db = memoryDb(current)
    const newer = { jobs: [{ id: 'job_1', techId: 'tech_alicia' }] } as unknown as StoreData
    const stale = { jobs: [{ id: 'job_1', techId: null }] } as unknown as StoreData
    const nextVersion = await writeAppDocumentIfVersion(db, newer, 1)
    assert.equal(nextVersion, 2)
    await assert.rejects(() => writeAppDocumentIfVersion(db, stale, 1), /out of date/)
    assert.equal((db.document.jobs[0] as { techId: string | null }).techId, 'tech_alicia')
    assert.equal(db.version, 2)
  })
})
