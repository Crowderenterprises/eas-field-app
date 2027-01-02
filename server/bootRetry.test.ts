import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import type { StoreData } from '../shared/types.ts'
import { retryOnStaleCopy } from './bootRetry.ts'
import { withGoliveDbLock } from './goliveDbLock.ts'
import { openDatabase, readAppRecord, writeAppDocument } from './postgres.ts'
import { createSeed } from './seed.ts'
import { nyDateISO } from '../shared/format.ts'
import { Store } from './store.ts'

function restore(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
}

function stripOnMyWayDefaults(data: StoreData) {
  for (const job of data.jobs) {
    delete job.onMyWayEmailed
    delete job.onMyWayTextSkip
    delete job.onMyWayEmailSkip
  }
}

describe('boot defaults and stale copies', { concurrency: false }, () => {
  test('a stale boot write re-reads and tries again', async () => {
    let version = 1
    let writes = 0
    let reloads = 0
    const saved = await retryOnStaleCopy(
      async () => {
        writes += 1
        if (writes < 3) throw new Error('The saved copy is out of date. Reload and try again.')
        return version
      },
      async () => {
        reloads += 1
        version += 1
      },
      { waitMs: () => 0 },
    )
    assert.equal(saved, 3)
    assert.equal(writes, 3)
    assert.equal(reloads, 2)
  })

  test('On my way defaults are filled in memory and do not rewrite the saved copy', async () => {
    const previous = { DATABASE_URL: process.env.DATABASE_URL, SAMPLE_DATA: process.env.SAMPLE_DATA }
    delete process.env.DATABASE_URL
    process.env.SAMPLE_DATA = 'on'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-boot-defaults-'))
    const file = path.join(dir, 'store.json')
    const seed = createSeed(nyDateISO())
    stripOnMyWayDefaults(seed)
    seed.tapTestLog ??= []
    seed.problemReports ??= []
    seed.errorLog ??= []
    seed.payoutWeeks ??= []
    writeFileSync(file, JSON.stringify(seed))
    const before = readFileSync(file, 'utf8')
    let store: Store | undefined
    try {
      store = await Store.open(file)
      const boot = await store.bootstrap()
      const job = boot.jobs.find((entry) => entry.id === 'job_jordan')
      assert.equal(job?.onMyWayEmailed, false)
      assert.equal(job?.onMyWayTextSkip, '')
      assert.equal(job?.onMyWayEmailSkip, '')
      const saved = JSON.parse(readFileSync(file, 'utf8')) as StoreData
      const stored = saved.jobs.find((entry) => entry.id === 'job_jordan')
      assert.equal(stored?.onMyWayEmailed, undefined)
      assert.equal(readFileSync(file, 'utf8'), before)
    } finally {
      await store?.close()
      restore(previous)
    }
  })

  test('Postgres boot retries when the old instance saves during the migration', async (t) => {
    const url = process.env.GOLIVE_TEST_DATABASE_URL
    if (!url) {
      t.skip('Set GOLIVE_TEST_DATABASE_URL to exercise the Postgres boot retry.')
      return
    }
    await withGoliveDbLock(async () => {
      const previous = {
        DATABASE_URL: process.env.DATABASE_URL,
        SAMPLE_DATA: process.env.SAMPLE_DATA,
        BOOT_RETRY_BASE_MS: process.env.BOOT_RETRY_BASE_MS,
        HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
        HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      }
      const setup = await openDatabase(url)
      await setup.query('DROP TABLE IF EXISTS app_document')
      await setup.query('DROP TABLE IF EXISTS schema_migrations')
      await setup.end()
      process.env.DATABASE_URL = url
      process.env.SAMPLE_DATA = 'on'
      process.env.BOOT_RETRY_BASE_MS = '0'
      delete process.env.HIGHLEVEL_TOKEN
      delete process.env.HIGHLEVEL_LOCATION_ID
      const dir = mkdtempSync(path.join(tmpdir(), 'eas-boot-race-'))
      const file = path.join(dir, 'store.json')
      let store: Store | undefined
      const locker = await openDatabase(url)
      try {
        const seed = createSeed('2026-12-27')
        stripOnMyWayDefaults(seed)
        seed.tapTestLog ??= []
        seed.problemReports ??= []
        seed.errorLog ??= []
        seed.payoutWeeks ??= []
        delete (seed as { crmOutbox?: unknown }).crmOutbox
        await writeAppDocument(locker, seed)
        await locker.query('BEGIN')
        await locker.query('SELECT document, version FROM app_document WHERE id = $1 FOR UPDATE', ['live'])
        const opening = Store.open(file)
        await new Promise((resolve) => setTimeout(resolve, 250))
        const locked = await readAppRecord(locker)
        assert.ok(locked)
        locked!.document.jobs[0]!.officeNotes = 'Saved by the instance that was still writing.'
        await locker.query(
          'UPDATE app_document SET document = $2::jsonb, version = version + 1, updated_at = now() WHERE id = $1',
          ['live', JSON.stringify(locked!.document)],
        )
        await locker.query('COMMIT')
        store = await opening
        const boot = await store.bootstrap()
        assert.equal(boot.jobs[0]?.officeNotes, 'Saved by the instance that was still writing.')
        assert.equal(boot.jobs.find((job) => job.id === 'job_jordan')?.onMyWayEmailed, false)
        assert.ok(Array.isArray(boot.crmOutbox))
        const check = await openDatabase(url)
        const saved = await readAppRecord(check)
        await check.end()
        assert.equal(saved?.document.jobs[0]?.officeNotes, 'Saved by the instance that was still writing.')
        assert.ok(Array.isArray(saved?.document.crmOutbox))
      } finally {
        await locker.query('ROLLBACK').catch(() => undefined)
        await locker.end().catch(() => undefined)
        await store?.close()
        restore(previous)
      }
    })
  })
})
