import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createSeed } from './seed.ts'
import { withLockedDocument, type Db } from './postgres.ts'

/** In-memory stand-in for the live row that records which statements asked for the full document. */
function fakeDb(startVersion: number) {
  const state = { version: startVersion, document: createSeed('2026-12-28'), fullReads: 0, writes: 0, sqls: [] as string[] }
  const db: Db = {
    async query(sql: string, params: unknown[] = []) {
      state.sqls.push(sql.trim().split('\n')[0])
      if (sql.includes('schema_migrations') || sql.startsWith('CREATE') || sql.startsWith('ALTER')) {
        return { rows: sql.includes('SELECT id FROM schema_migrations') ? [{ id: 'seen' }] : [], rowCount: 1 }
      }
      if (sql.includes('FOR UPDATE')) {
        if (sql.includes('SELECT document')) state.fullReads += 1
        return { rows: [{ document: structuredClone(state.document), version: state.version }], rowCount: 1 }
      }
      if (sql.startsWith('SELECT document FROM app_document')) {
        state.fullReads += 1
        return { rows: [{ document: structuredClone(state.document) }], rowCount: 1 }
      }
      if (sql.includes('UPDATE app_document')) {
        if (Number(params[2]) !== state.version) return { rows: [], rowCount: 0 }
        state.document = JSON.parse(String(params[1]))
        state.version += 1
        state.writes += 1
        return { rows: [], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    },
    async end() {},
  }
  return { db, state }
}

describe('locked writes avoid downloading the document when the cached copy is current', () => {
  test('same version: no full read, change is saved and bumps the version', async () => {
    const { db, state } = fakeDb(7)
    const cached = { document: structuredClone(state.document), version: 7 }
    const out = await withLockedDocument(db, (current) => {
      current!.settings.misterBrushSplit = 0.45
      return { data: current!, result: current!.settings.misterBrushSplit }
    }, cached)
    assert.equal(out, 0.45)
    assert.equal(state.fullReads, 0)
    assert.equal(state.writes, 1)
    assert.equal(state.version, 8)
    assert.equal(state.document.settings.misterBrushSplit, 0.45)
  })

  test('same version and no change: no full read and no write', async () => {
    const { db, state } = fakeDb(3)
    const cached = { document: structuredClone(state.document), version: 3 }
    await withLockedDocument(db, (current) => ({ data: current!, result: null }), cached)
    assert.equal(state.fullReads, 0)
    assert.equal(state.writes, 0)
  })

  test('newer stored version: the stored document is loaded and used instead of the stale copy', async () => {
    const { db, state } = fakeDb(9)
    state.document.settings.misterBrushSplit = 0.6
    const stale = structuredClone(state.document)
    stale.settings.misterBrushSplit = 0.1
    const seen = await withLockedDocument(db, (current) => ({ data: current!, result: current!.settings.misterBrushSplit }), { document: stale, version: 8 })
    assert.equal(seen, 0.6)
    assert.equal(state.fullReads, 1)
    assert.equal(state.writes, 0)
  })

  test('a failed change leaves the caller copy alone because the store hands over a clone', async () => {
    const { db, state } = fakeDb(4)
    const held = structuredClone(state.document)
    const before = JSON.stringify(held)
    await assert.rejects(() => withLockedDocument(db, (current) => {
      current!.settings.misterBrushSplit = 0.9
      throw new Error('stop')
    }, { document: structuredClone(held), version: 4 }))
    assert.equal(JSON.stringify(held), before)
    assert.equal(state.writes, 0)
    assert.ok(state.sqls.includes('ROLLBACK'))
  })
})
