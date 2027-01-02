import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { SETTLED_OUTSIDE_APP, settledOutsideApp } from '../shared/settledHistory.ts'
import { techStatement } from '../shared/selectors.ts'
import { runAs } from './access.ts'
import { jobsCsv, payoutsCsv } from './exportCsv.ts'
import { highLevelFetch } from './highlevelFetch.ts'
import { withGoliveDbLock } from './goliveDbLock.ts'
import { openDatabase, readAppRecord, writeAppDocument } from './postgres.ts'
import { Store } from './store.ts'

function restore(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
}

function historyFetch(startTime: string, options?: { failStatus?: number; failTimes?: number }) {
  let failures = 0
  const requested: string[] = []
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input)
    requested.push(url)
    if (url.includes('/calendars/events')) {
      if (options?.failStatus && failures < (options.failTimes ?? 99)) {
        failures += 1
        return new Response(JSON.stringify({ message: 'calendar busy' }), { status: options.failStatus })
      }
      const calendarId = new URL(url).searchParams.get('calendarId')
      if (calendarId !== '04TUmQ40zQ6XLv8jKJkw') return new Response(JSON.stringify({ events: [] }), { status: 200 })
      return new Response(JSON.stringify({
        events: [{
          id: 'R9vgnSfPAnjOvUZk3fnF',
          calendarId,
          contactId: 'contact_chandra',
          assignedUserId: 'IJQgtvjoavGcYSQ8efSD',
          startTime,
          endTime: startTime,
          appointmentStatus: 'showed',
          title: 'Inspection',
        }],
      }), { status: 200 })
    }
    if (url.includes('/contacts/contact_chandra')) {
      return new Response(JSON.stringify({ contact: { id: 'contact_chandra', name: 'Chandra Vargas', phone: '', email: '', tags: [] } }), { status: 200 })
    }
    if (url.includes('/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
    if (url.includes('/invoices/')) return new Response(JSON.stringify({ invoices: [] }), { status: 200 })
    return new Response('{}', { status: 404 })
  }
  return { fetchImpl, requested }
}

describe('boot correction and settled history', { concurrency: false }, () => {
  test('HighLevel reads retry 429 and 5xx, then keep the status and message', async () => {
    const previous = process.env.HIGHLEVEL_RETRY_BASE_MS
    process.env.HIGHLEVEL_RETRY_BASE_MS = '0'
    let calls = 0
    const fetchImpl: typeof fetch = async () => {
      calls += 1
      if (calls < 3) return new Response(JSON.stringify({ message: 'slow down' }), { status: calls === 1 ? 429 : 503 })
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    try {
      const response = await highLevelFetch(fetchImpl, 'https://services.leadconnectorhq.com/calendars/events', {}, 'calendar events')
      assert.equal(response.status, 200)
      assert.equal(calls, 3)
    } finally {
      restore({ HIGHLEVEL_RETRY_BASE_MS: previous })
    }
  })

  test('a failed date correction reports the HighLevel status and message', async () => {
    const previous = {
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_RETRY_BASE_MS: process.env.HIGHLEVEL_RETRY_BASE_MS,
    }
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    process.env.SAMPLE_DATA = 'off'
    process.env.HIGHLEVEL_RETRY_BASE_MS = '0'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-correct-fail-'))
    const store = new Store(path.join(dir, 'store.json'))
    const office = { role: 'office' as const, techId: null, name: 'Office' }
    const ok = historyFetch('2026-08-29T09:00:00-04:00')
    try {
      await runAs(office, () => store.importHighLevelHistory(ok.fetchImpl))
      const job = (await store.bootstrap()).jobs.find((entry) => entry.id === 'job_hl_R9vgnSfPAnjOvUZk3fnF')!
      await runAs(office, () => store.updateJob(job.id, { date: '2026-08-30' }))
      const failed = historyFetch('2026-08-29T09:00:00-04:00', { failStatus: 503 })
      const result = await store.correctImportedJobDates(failed.fetchImpl)
      assert.equal(result.changed, 0)
      assert.equal(result.statusCode, 503)
      assert.match(result.error ?? '', /503/)
      assert.match(result.error ?? '', /calendar busy/)
      assert.equal((await store.bootstrap()).jobs.find((entry) => entry.id === job.id)?.date, '2026-08-30')
    } finally {
      await store.close()
      restore(previous)
    }
  })

  test('date correction retries a 429 and does not load contacts', async () => {
    const previous = {
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_RETRY_BASE_MS: process.env.HIGHLEVEL_RETRY_BASE_MS,
    }
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    process.env.SAMPLE_DATA = 'off'
    process.env.HIGHLEVEL_RETRY_BASE_MS = '0'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-correct-retry-'))
    const store = new Store(path.join(dir, 'store.json'))
    const office = { role: 'office' as const, techId: null, name: 'Office' }
    const ok = historyFetch('2026-08-29T09:00:00-04:00')
    try {
      await runAs(office, () => store.importHighLevelHistory(ok.fetchImpl))
      const job = (await store.bootstrap()).jobs.find((entry) => entry.id === 'job_hl_R9vgnSfPAnjOvUZk3fnF')!
      await runAs(office, () => store.updateJob(job.id, { date: '2026-08-30', techId: 'tech_crowder' }))
      const retry = historyFetch('2026-08-29T09:00:00-04:00', { failStatus: 429, failTimes: 1 })
      const corrected = await store.correctImportedJobDates(retry.fetchImpl)
      assert.equal(corrected.changed, 1)
      assert.equal(retry.requested.some((url) => url.includes('/contacts/')), false)
      const fixed = (await store.bootstrap()).jobs.find((entry) => entry.id === job.id)
      assert.equal(fixed?.date, '2026-08-29')
      assert.equal(fixed?.techId, 'tech_crowder')
    } finally {
      await store.close()
      restore(previous)
    }
  })

  test('imported history before go-live stays settled and out of commission', async () => {
    const previous = {
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
    }
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    process.env.SAMPLE_DATA = 'off'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-settled-'))
    const store = new Store(path.join(dir, 'store.json'))
    const office = { role: 'office' as const, techId: null, name: 'Office' }
    const ok = historyFetch('2026-08-29T09:00:00-04:00')
    try {
      await runAs(office, () => store.importHighLevelHistory(ok.fetchImpl))
      const boot = await store.bootstrap()
      const job = boot.jobs.find((entry) => entry.id === 'job_hl_R9vgnSfPAnjOvUZk3fnF')!
      assert.equal(job.status, 'completed')
      assert.equal(settledOutsideApp(job, boot), true)
      assert.equal(job.payTerms, null)
      const techId = job.techId
      assert.ok(techId)
      const paid = {
        ...boot,
        jobs: boot.jobs.map((entry) => entry.id === job.id ? {
          ...entry,
          paymentUnknown: false,
          payTerms: {
            mode: 'percent' as const,
            commissionRate: 0.3,
            flatByItem: {},
            tipsEnabled: true,
            tipSplit: 'tech' as const,
            tipTechShare: 1,
            effectiveDate: entry.date,
          },
        } : entry),
        payments: [...boot.payments, {
          id: 'pay_history',
          jobId: job.id,
          method: 'card' as const,
          status: 'succeeded' as const,
          amount: 99,
          tip: 10,
          surcharge: 0,
          surchargePercent: 0,
          reference: 'HIST',
          brand: '',
          last4: '',
          createdAt: '2026-08-29T15:00:00.000Z',
          confirmedAt: '2026-08-29T15:00:00.000Z',
          recordedByName: 'HighLevel import',
          recordedByUserId: null,
        }],
      }
      const statement = techStatement(paid, techId)
      assert.equal(statement?.lines.some((line) => line.jobId === job.id), false)
      assert.equal(statement?.earned ?? 0, 0)
      assert.equal(statement?.cardTips ?? 0, 0)
      assert.match(jobsCsv(paid), new RegExp(SETTLED_OUTSIDE_APP))
      const csv = payoutsCsv(paid, { start: '2026-08-24', end: '2026-08-30' }, techId)
      assert.match(csv, new RegExp(SETTLED_OUTSIDE_APP))
      assert.equal(boot.jobs.some((entry) => entry.id === job.id), true)
    } finally {
      await store.close()
      restore(previous)
    }
  })

  test('Postgres boot corrects imported dates after migrations and clears settled pay terms', async (t) => {
    const url = process.env.GOLIVE_TEST_DATABASE_URL
    if (!url) {
      t.skip('Set GOLIVE_TEST_DATABASE_URL to exercise the Postgres boot path.')
      return
    }
    await withGoliveDbLock(async () => {
      const previous = {
        DATABASE_URL: process.env.DATABASE_URL,
        HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
        HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
        SAMPLE_DATA: process.env.SAMPLE_DATA,
        HIGHLEVEL_RETRY_BASE_MS: process.env.HIGHLEVEL_RETRY_BASE_MS,
      }
      const db = await openDatabase(url)
      await db.query('DROP TABLE IF EXISTS app_document')
      await db.query('DROP TABLE IF EXISTS schema_migrations')
      await db.end()
      process.env.DATABASE_URL = url
      process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
      process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
      process.env.SAMPLE_DATA = 'off'
      process.env.HIGHLEVEL_RETRY_BASE_MS = '0'
      const dir = mkdtempSync(path.join(tmpdir(), 'eas-pg-correct-'))
      const file = path.join(dir, 'store.json')
      const office = { role: 'office' as const, techId: null, name: 'Office' }
      const ok = historyFetch('2026-08-29T09:00:00-04:00')
      const originalFetch = globalThis.fetch
      let first: Store | undefined
      let second: Store | undefined
      globalThis.fetch = ok.fetchImpl
      try {
        first = await Store.open(file)
        await runAs(office, () => first!.importHighLevelHistory(ok.fetchImpl))
        const job = (await first.bootstrap()).jobs.find((entry) => entry.id === 'job_hl_R9vgnSfPAnjOvUZk3fnF')!
        await runAs(office, () => first!.updateJob(job.id, { date: '2026-08-30', techId: 'tech_crowder' }))
        const recordDb = await openDatabase(url)
        const record = await readAppRecord(recordDb)
        assert.ok(record)
        const stored = record!.document.jobs.find((entry) => entry.id === job.id)!
        stored.payTerms = {
          mode: 'percent',
          commissionRate: 0.3,
          flatByItem: {},
          tipsEnabled: true,
          tipSplit: 'tech',
          tipTechShare: 1,
          effectiveDate: stored.date,
        }
        await writeAppDocument(recordDb, record!.document)
        await recordDb.end()
        await first.close()
        first = undefined
        globalThis.fetch = ok.fetchImpl
        second = await Store.open(file)
        const boot = await second.bootstrap()
        const fixed = boot.jobs.find((entry) => entry.id === job.id)
        assert.equal(fixed?.date, '2026-08-29')
        assert.equal(fixed?.techId, 'tech_crowder')
        assert.equal(fixed?.payTerms, null)
        const migrations = await openDatabase(url)
        const applied = await migrations.query('SELECT id FROM schema_migrations ORDER BY id')
        await migrations.end()
        assert.deepEqual(applied.rows.map((row) => row.id), ['001_app_document', '002_document_version'])
      } finally {
        globalThis.fetch = originalFetch
        await first?.close()
        await second?.close()
        restore(previous)
      }
    })
  })
})
