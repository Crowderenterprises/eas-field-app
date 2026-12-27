import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import type { StoreData } from '../shared/types.ts'
import { googleCalendar } from './adapters.ts'
import { createApp } from './app.ts'
import { withGoliveDbLock } from './goliveDbLock.ts'
import { openDatabase } from './postgres.ts'
import { resetLoginLimits } from './rateLimit.ts'
import { Store } from './store.ts'

function listen(file: string) {
  const { app } = createApp(file)
  const server = app.listen(0, '127.0.0.1')
  return new Promise<{ port: number; close: () => Promise<void> }>((resolve) => {
    server.once('listening', () => {
      const port = (server.address() as AddressInfo).port
      resolve({
        port,
        close: () => new Promise((done, reject) => server.close((err) => (err ? reject(err) : done()))),
      })
    })
  })
}

async function j(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  const text = await res.text()
  const body = text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) as Record<string, unknown> : { raw: text }
  return { status: res.status, body, text }
}

async function withLocalAuth(run: (ctx: {
  base: string
  file: string
  ownerToken: string
  officeToken: string
  techToken: string
  otherTechToken: string
}) => Promise<void>) {
  resetLoginLimits()
  const ownerPassword = randomBytes(12).toString('base64url')
  const officePassword = randomBytes(12).toString('base64url')
  const techPassword = randomBytes(12).toString('base64url')
  const otherPassword = randomBytes(12).toString('base64url')
  const previous = {
    AUTH_MODE: process.env.AUTH_MODE,
    LOCAL_ADMIN_USERNAME: process.env.LOCAL_ADMIN_USERNAME,
    LOCAL_ADMIN_PASSWORD: process.env.LOCAL_ADMIN_PASSWORD,
  }
  process.env.AUTH_MODE = 'local'
  process.env.LOCAL_ADMIN_USERNAME = 'owner'
  process.env.LOCAL_ADMIN_PASSWORD = ownerPassword
  const dir = mkdtempSync(path.join(tmpdir(), 'eas-roles-'))
  const file = path.join(dir, 'store.json')
  const { port, close } = await listen(file)
  const base = `http://127.0.0.1:${port}`
  try {
    const ownerLogin = await j(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'owner', password: ownerPassword }),
    })
    assert.equal(ownerLogin.status, 200)
    const ownerToken = String(ownerLogin.body.token ?? '')
    const ownerAuth = { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' }
    for (const account of [
      { username: 'desk', password: officePassword, name: 'Office Desk', role: 'office' },
      { username: 'marcus', password: techPassword, name: 'Marcus Hale', role: 'technician', techId: 'tech_marcus' },
      { username: 'alicia', password: otherPassword, name: 'Alicia Nguyen', role: 'technician', techId: 'tech_alicia' },
    ]) {
      const created = await j(`${base}/api/auth/accounts`, { method: 'POST', headers: ownerAuth, body: JSON.stringify(account) })
      assert.equal(created.status, 200)
    }
    const officeLogin = await j(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'desk', password: officePassword }),
    })
    const techLogin = await j(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'marcus', password: techPassword }),
    })
    const otherLogin = await j(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'alicia', password: otherPassword }),
    })
    assert.equal(officeLogin.status, 200)
    assert.equal(techLogin.status, 200)
    assert.equal(otherLogin.status, 200)
    await run({
      base,
      file,
      ownerToken,
      officeToken: String(officeLogin.body.token ?? ''),
      techToken: String(techLogin.body.token ?? ''),
      otherTechToken: String(otherLogin.body.token ?? ''),
    })
    const raw = readFileSync(file, 'utf8')
    assert.equal(raw.includes(ownerPassword), false)
    assert.equal(raw.includes(techPassword), false)
    assert.match(raw, /\$2[aby]\$/)
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value == null) delete process.env[key]
      else process.env[key] = value
    }
    resetLoginLimits()
    await close()
  }
}

describe('multi-user go-live prep', { concurrency: false }, () => {
  test('a technician sees only their jobs and not another tech pay rate', async () => {
    await withLocalAuth(async ({ base, techToken }) => {
      const boot = await j(`${base}/api/bootstrap`, { headers: { authorization: `Bearer ${techToken}` } })
      assert.equal(boot.status, 200)
      const jobs = boot.body.jobs as { id: string; techId: string }[]
      assert.ok(jobs.length > 0)
      assert.ok(jobs.every((job) => job.techId === 'tech_marcus'))
      assert.equal(jobs.some((job) => job.id === 'job_camila'), false)
      const techs = boot.body.techs as { id: string; name: string }[]
      assert.deepEqual(techs.map((tech) => tech.id), ['tech_marcus'])
      assert.equal(JSON.stringify(boot.body).includes('Alicia'), false)
      assert.equal((boot.body.auditLog as unknown[]).length, 0)
    })
  })

  test('a technician cannot change prices, confirm Zelle, or open the audit log', async () => {
    await withLocalAuth(async ({ base, techToken, ownerToken }) => {
      const tech = { authorization: `Bearer ${techToken}`, 'content-type': 'application/json' }
      const price = await j(`${base}/api/catalog/cat_duct`, {
        method: 'PATCH',
        headers: tech,
        body: JSON.stringify({ price: 1 }),
      })
      assert.equal(price.status, 403)
      const jobPrice = await j(`${base}/api/jobs/job_jordan`, {
        method: 'PATCH',
        headers: tech,
        body: JSON.stringify({ officeNotes: 'tech should not edit' }),
      })
      assert.equal(jobPrice.status, 403)
      const boot = await j(`${base}/api/bootstrap`, { headers: { authorization: `Bearer ${ownerToken}` } })
      const pending = (boot.body.payments as { id: string; status: string; jobId: string }[]).find((entry) => entry.status === 'pending')
      assert.ok(pending)
      const paymentId = pending!.id
      const confirm = await j(`${base}/api/payments/${paymentId}/resolve`, {
        method: 'POST',
        headers: tech,
        body: JSON.stringify({ action: 'confirm' }),
      })
      assert.equal(confirm.status, 403)
      const audit = await j(`${base}/api/audit`, { headers: { authorization: `Bearer ${techToken}` } })
      assert.equal(audit.status, 403)
      const exported = await j(`${base}/api/export/jobs`, { headers: { authorization: `Bearer ${techToken}` } })
      assert.equal(exported.status, 403)
      const pendingJob = (boot.body.jobs as { id: string; customerId: string }[]).find((job) => job.id === pending!.jobId)
      const pendingCustomer = (boot.body.customers as { id: string; name: string }[]).find((customer) => customer.id === pendingJob?.customerId)
      const signed = await j(`${base}/api/jobs/${pending!.jobId}/sign`, {
        method: 'POST',
        headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ signatureName: pendingCustomer?.name ?? 'Customer', signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }),
      })
      assert.equal(signed.status, 200)
      const ownerConfirm = await j(`${base}/api/payments/${paymentId}/resolve`, {
        method: 'POST',
        headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'confirm' }),
      })
      assert.equal(ownerConfirm.status, 200)
    })
  })

  test('office can add and disable a login, and cannot open the owner audit log', async () => {
    await withLocalAuth(async ({ base, officeToken, ownerToken }) => {
      const office = { authorization: `Bearer ${officeToken}`, 'content-type': 'application/json' }
      const password = randomBytes(12).toString('base64url')
      const created = await j(`${base}/api/auth/accounts`, {
        method: 'POST',
        headers: office,
        body: JSON.stringify({ username: 'devin', password, name: 'Devin Brooks', role: 'technician', techId: 'tech_devin' }),
      })
      assert.equal(created.status, 200)
      const id = String(created.body.id ?? '')
      const disabled = await j(`${base}/api/auth/accounts/${id}/disable`, { method: 'POST', headers: office, body: '{}' })
      assert.equal(disabled.status, 200)
      const login = await j(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'devin', password }),
      })
      assert.equal(login.status, 401)
      const audit = await j(`${base}/api/audit`, { headers: { authorization: `Bearer ${officeToken}` } })
      assert.equal(audit.status, 403)
      const exported = await j(`${base}/api/export/payments`, { headers: { authorization: `Bearer ${officeToken}` } })
      assert.equal(exported.status, 403)
      const ownerAudit = await j(`${base}/api/audit`, { headers: { authorization: `Bearer ${ownerToken}` } })
      assert.equal(ownerAudit.status, 200)
      const entries = ownerAudit.body as unknown as { action: string; detail: string }[]
      assert.ok(entries.some((entry) => entry.action === 'user_change' && entry.detail.includes('devin')))
    })
  })

  test('owner can export jobs, invoices, and payments, and the audit log records a price change', async () => {
    await withLocalAuth(async ({ base, ownerToken }) => {
      const owner = { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' }
      const changed = await j(`${base}/api/catalog/cat_duct`, {
        method: 'PATCH',
        headers: owner,
        body: JSON.stringify({ name: 'Air duct cleaning', price: 188 }),
      })
      assert.equal(changed.status, 200)
      const audit = await j(`${base}/api/audit`, { headers: { authorization: `Bearer ${ownerToken}` } })
      const entries = audit.body as unknown as { action: string }[]
      assert.ok(entries.some((entry) => entry.action === 'price_change'))
      for (const kind of ['jobs', 'invoices', 'payments']) {
        const csv = await fetch(`${base}/api/export/${kind}`, { headers: { authorization: `Bearer ${ownerToken}` } })
        assert.equal(csv.status, 200)
        const text = await csv.text()
        assert.match(text, /^id,/)
      }
    })
  })

  test('an expired session is rejected', async () => {
    const password = randomBytes(12).toString('base64url')
    const previous = {
      AUTH_MODE: process.env.AUTH_MODE,
      LOCAL_ADMIN_USERNAME: process.env.LOCAL_ADMIN_USERNAME,
      LOCAL_ADMIN_PASSWORD: process.env.LOCAL_ADMIN_PASSWORD,
    }
    process.env.AUTH_MODE = 'local'
    process.env.LOCAL_ADMIN_USERNAME = 'owner'
    process.env.LOCAL_ADMIN_PASSWORD = password
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-expiry-'))
    const file = path.join(dir, 'store.json')
    try {
      const store = new Store(file)
      await store.ensureLocalAdmin()
      const login = await store.login('owner', password)
      const data = JSON.parse(readFileSync(file, 'utf8')) as StoreData
      assert.ok(data.sessions[0])
      const lifetime = Date.parse(data.sessions[0].expiresAt) - Date.parse(data.sessions[0].createdAt)
      assert.ok(lifetime <= 12 * 60 * 60 * 1000 + 1000)
      assert.ok(lifetime >= 11 * 60 * 60 * 1000)
      for (const session of data.sessions) session.expiresAt = '2000-01-01T00:00:00.000Z'
      writeFileSync(file, JSON.stringify(data))
      const again = new Store(file)
      assert.equal(await again.viewerForToken(login.token), null)
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

  test('login stops after five bad tries', async () => {
    resetLoginLimits()
    const password = randomBytes(12).toString('base64url')
    const previous = {
      AUTH_MODE: process.env.AUTH_MODE,
      LOCAL_ADMIN_USERNAME: process.env.LOCAL_ADMIN_USERNAME,
      LOCAL_ADMIN_PASSWORD: process.env.LOCAL_ADMIN_PASSWORD,
    }
    process.env.AUTH_MODE = 'local'
    process.env.LOCAL_ADMIN_USERNAME = 'owner'
    process.env.LOCAL_ADMIN_PASSWORD = password
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-limit-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      for (let i = 0; i < 5; i += 1) {
        const bad = await j(`${base}/api/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username: 'owner', password: 'wrong-password' }),
        })
        assert.equal(bad.status, 401)
      }
      const blocked = await j(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'owner', password }),
      })
      assert.equal(blocked.status, 429)
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
      resetLoginLimits()
      await close()
    }
  })

  test('calendar dry-run logs a booked job and does not call Google', async () => {
    const calls: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      calls.push(String(input))
      return original(input, init)
    }
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-cal-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    try {
      const result = await googleCalendar.upsertJobEvent(
        { jobId: 'job_jordan', title: 'Jordan Ellis', date: '2026-12-16', start: '08:00', end: '10:00' },
        {
          env: {
            GOOGLE_CALENDAR_SEND: '1',
            GOOGLE_CALENDAR_ID: 'calendar',
            GOOGLE_CALENDAR_CLIENT_EMAIL: 'calendar@example.com',
            GOOGLE_CALENDAR_PRIVATE_KEY: 'not-a-real-key',
          } as NodeJS.ProcessEnv,
          fetchImpl: async (input) => {
            calls.push(String(input))
            return new Response('no', { status: 500 })
          },
        },
      )
      assert.equal(result.ok, true)
      assert.equal(result.reason, 'dry_run')
      const base = `http://127.0.0.1:${port}`
      const created = await j(`${base}/api/jobs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          customerId: 'cust_jordan',
          techId: 'tech_marcus',
          date: '2026-12-20',
          start: '09:00',
          end: '10:00',
          catalogIds: ['cat_duct'],
        }),
      })
      assert.equal(created.status, 200)
      const preview = await j(`${base}/api/calendar/dry-run`)
      assert.equal(preview.status, 200)
      const rows = preview.body as unknown as { mode: string; title: string }[]
      assert.ok(rows.some((row) => row.mode === 'dry_run' && row.title === 'Jordan Ellis'))
      assert.equal(calls.some((url) => url.includes('googleapis.com')), false)
    } finally {
      globalThis.fetch = original
      await close()
    }
  })

  test('CRM dry-run shows the contact, note, tags, and invoice, and Mister Brush stays do-not-disturb', async () => {
    const calls: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      calls.push(String(input))
      return original(input, init)
    }
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-crm-dry-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const done = await j(`${base}/api/jobs/job_camila/status`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'completed' }),
      })
      assert.equal(done.status, 200)
      const preview = await j(`${base}/api/crm/dry-run`)
      assert.equal(preview.status, 200)
      const rows = preview.body as unknown as {
        customerContact: string
        contact: { phone: string; name: string }
        tags: string[]
        note: string
        invoice: { photos: unknown[]; lines: unknown[] } | null
        wouldMessageCustomer: boolean
        wouldSend: boolean
      }[]
      const brush = rows.find((row) => row.customerContact === 'suppressed')
      assert.ok(brush)
      assert.equal(brush?.contact.phone, '')
      assert.equal(brush?.contact.name, '')
      assert.ok(brush?.tags.includes('do-not-disturb'))
      assert.match(brush?.note ?? '', /Mister Brush/)
      assert.equal(brush?.wouldMessageCustomer, false)
      assert.equal(brush?.wouldSend, false)
      assert.ok((brush?.invoice?.lines.length ?? 0) > 0)
      assert.equal(calls.some((url) => url.includes('leadconnectorhq.com')), false)
    } finally {
      globalThis.fetch = original
      await close()
    }
  })

  test('local Postgres migrates, and two workers editing different jobs do not lose updates', async (t) => {
    const url = process.env.GOLIVE_TEST_DATABASE_URL
    if (!url) {
      t.skip('Set GOLIVE_TEST_DATABASE_URL to exercise local Postgres.')
      return
    }
    await withGoliveDbLock(async () => {
      const db = await openDatabase(url)
      await db.query('DROP TABLE IF EXISTS app_document')
      await db.query('DROP TABLE IF EXISTS schema_migrations')
      await db.end()
      const previous = process.env.DATABASE_URL
      process.env.DATABASE_URL = url
      const dir = mkdtempSync(path.join(tmpdir(), 'eas-pg-multi-'))
      const file = path.join(dir, 'store.json')
      let first: Store | undefined
      let second: Store | undefined
      let reader: Store | undefined
      try {
        first = await Store.open(file)
        const migrated = await openDatabase(url)
        const applied = await migrated.query('SELECT id FROM schema_migrations ORDER BY id')
        assert.deepEqual(applied.rows.map((row) => row.id), ['001_app_document', '002_document_version'])
        await migrated.end()
        second = await Store.open(file)
        await Promise.all([
          first.updateJob('job_jordan', { officeNotes: 'Marcus desk note' }),
          second.updateJob('job_camila', { officeNotes: 'Alicia desk note' }),
        ])
        reader = await Store.open(file)
        const boot = await reader.bootstrap()
        assert.equal(boot.jobs.find((job) => job.id === 'job_jordan')?.officeNotes, 'Marcus desk note')
        assert.equal(boot.jobs.find((job) => job.id === 'job_camila')?.officeNotes, 'Alicia desk note')
      } finally {
        await first?.close()
        await second?.close()
        await reader?.close()
        if (previous == null) delete process.env.DATABASE_URL
        else process.env.DATABASE_URL = previous
      }
    })
  })
})
