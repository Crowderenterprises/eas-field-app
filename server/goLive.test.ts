import assert from 'node:assert/strict'
import { createSign, generateKeyPairSync, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { HIGHLEVEL_LOCATION_ID } from '../shared/goLive.ts'
import { emptyTheme, parseTheme, personKey, themeFor, withTheme } from '../shared/theme.ts'
import { ZELLE } from '../shared/brand.ts'
import type { StoreData } from '../shared/types.ts'
import { clearKeyCache, scopeStore, verifyAccessToken } from './access.ts'
import { createApp } from './app.ts'
import { highlevel, type CrmPayload } from './adapters.ts'
import { withGoliveDbLock } from './goliveDbLock.ts'
import { openDatabase, readAppDocument, sanitizeDbError, writeAppDocument, type Db } from './postgres.ts'
import { createSeed } from './seed.ts'
import { Store } from './store.ts'

const blocked = ['enterprisescrowder', 'gmail.com'].join('@')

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
  const body = await res.json() as Record<string, unknown>
  return { status: res.status, body }
}

function memoryDb() {
  let document: StoreData | null = null
  let version = 0
  const migrations = new Set<string>()
  const sql: string[] = []
  const db: Db = {
    async query(statement, params) {
      sql.push(statement)
      if (statement.includes('FROM schema_migrations')) {
        const id = String(params?.[0] ?? '')
        return { rows: migrations.has(id) ? [{ id }] : [], rowCount: migrations.has(id) ? 1 : 0 }
      }
      if (statement.includes('INSERT INTO schema_migrations')) {
        migrations.add(String(params?.[0] ?? ''))
        return { rows: [], rowCount: 1 }
      }
      if (statement.includes('FROM app_document')) {
        return { rows: document ? [{ document, version }] : [], rowCount: document ? 1 : 0 }
      }
      if (statement.includes('INSERT INTO app_document')) {
        document = JSON.parse(String(params?.[1])) as StoreData
        version += 1
        return { rows: [], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    },
    async end() {},
  }
  return { db, sql, read: () => document }
}

function signToken(privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'], payload: Record<string, unknown>) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'test-key', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const signature = createSign('RSA-SHA256').update(`${header}.${body}`).sign(privateKey).toString('base64url')
  return `${header}.${body}.${signature}`
}

describe('go-live preparation', { concurrency: false }, () => {
  test('each person keeps their own color mode', () => {
    const marcus = personKey({ role: 'technician', techId: 'tech_marcus', name: 'Marcus Hale' })
    const office = personKey({ role: 'owner', techId: '', name: 'Mr. Crowder' })
    const memory = withTheme(withTheme(emptyTheme(), marcus, 'dark'), office, 'light')
    assert.equal(themeFor(memory, marcus), 'dark')
    assert.equal(themeFor(memory, office), 'light')
    assert.equal(themeFor(memory, null), 'light')
    assert.equal(parseTheme(JSON.stringify(memory)).people[marcus!], 'dark')
  })

  test('a technician only receives their own jobs', () => {
    const data = createSeed('2026-12-16')
    const marcus = scopeStore(data, { role: 'technician', techId: 'tech_marcus', name: 'Marcus Hale' })
    assert.ok(marcus.jobs.length > 0)
    assert.ok(marcus.jobs.every((job) => job.techId === 'tech_marcus'))
    assert.equal(marcus.jobs.some((job) => job.id === 'job_helen'), false)
    assert.equal(marcus.users.length, 0)
    assert.equal(marcus.sessions.length, 0)
    assert.deepEqual(marcus.techs.map((tech) => tech.id), ['tech_marcus'])
    assert.equal(JSON.stringify(marcus).includes('Alicia'), false)
    assert.equal(JSON.stringify(marcus).includes('Devin'), false)
    const owner = scopeStore(data, { role: 'owner', techId: null, name: 'Office' })
    assert.equal(owner.jobs.length, data.jobs.length)
    assert.equal(owner.users.length, 0)
  })

  test('finished work is queued for the CRM and nothing is sent', async () => {
    const calls: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      calls.push(String(input))
      return original(input, init)
    }
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-crm-'))
    const file = path.join(dir, 'store.json')
    const { port, close } = await listen(file)
    try {
      const base = `http://127.0.0.1:${port}`
      const completed = await j(`${base}/api/jobs/job_camila/status`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'completed' }),
      })
      assert.equal(completed.status, 200)
      const note = await j(`${base}/api/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jobId: 'job_jordan', authorName: 'Marcus Hale', authorRole: 'technician', body: 'Filter looks fine. Sample note.' }),
      })
      assert.equal(note.status, 200)
      const signed = await j(`${base}/api/estimates/est_ruth/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signatureName: 'Ruth Sample', signatureDataUrl: 'data:image/png;base64,abc' }),
      })
      assert.equal(signed.status, 200)
      const boot = await j(`${base}/api/bootstrap`)
      const outbox = boot.body.crmOutbox as { kind: string; customerContact: string; reason: string; locationId: string; summary: string }[]
      const finished = outbox.find((event) => event.kind === 'job_completed')
      assert.equal(finished?.customerContact, 'suppressed')
      assert.equal(finished?.reason, 'not_configured')
      assert.equal(finished?.locationId, HIGHLEVEL_LOCATION_ID)
      assert.equal(outbox.some((event) => event.kind === 'note_added'), true)
      assert.equal(outbox.some((event) => event.kind === 'estimate_signed'), true)
      assert.equal(calls.some((url) => url.includes('leadconnector')), false)
      assert.equal(JSON.stringify(boot.body).includes(blocked), false)
      const settings = boot.body.settings as { zelleContact: string; zelleName: string }
      assert.equal(settings.zelleContact, ZELLE.tag)
      assert.equal(settings.zelleName, ZELLE.name)
    } finally {
      globalThis.fetch = original
      await close()
    }
  })

  test('the demo stays open and passwords are refused', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-auth-'))
    const file = path.join(dir, 'store.json')
    const { port, close } = await listen(file)
    try {
      const base = `http://127.0.0.1:${port}`
      const ready = await j(`${base}/api/readiness`)
      assert.equal(ready.status, 200)
      assert.equal(ready.body.demo, true)
      assert.equal(ready.body.liveCharges, false)
      assert.equal((ready.body.storage as { active: string }).active, 'file')
      assert.equal((ready.body.crm as { reason: string; locationId: string }).reason, 'not_configured')
      assert.equal((ready.body.crm as { locationId: string }).locationId, HIGHLEVEL_LOCATION_ID)
      assert.equal(JSON.stringify(ready.body).includes(blocked), false)
      const names = (ready.body.payments as { name: string }[]).map((item) => item.name)
      assert.deepEqual(names, ['Card', 'Apple Pay', 'Google Pay', 'Payment link', 'Zelle', 'Tap to Pay'])
      const boot = await j(`${base}/api/bootstrap`)
      const jobs = boot.body.jobs as { id: string }[]
      assert.equal(jobs.some((job) => job.id === 'job_helen'), true)
      assert.equal(jobs.some((job) => job.id === 'job_jordan'), true)
      const password = await j(`${base}/api/auth/session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'not-stored' }),
      })
      assert.equal(password.status, 400)
      assert.match(String(password.body.error), /does not take a password/)
      const localOff = await j(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'office', password: randomBytes(12).toString('base64url') }),
      })
      assert.equal(localOff.status, 503)
    } finally {
      await close()
    }
  })

  test('account mode uses a signed token and hides other jobs', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const jwk = publicKey.export({ format: 'jwk' }) as { kid?: string }
    jwk.kid = 'test-key'
    clearKeyCache()
    const previous = {
      AUTH_MODE: process.env.AUTH_MODE,
      AUTH_ISSUER: process.env.AUTH_ISSUER,
      AUTH_AUDIENCE: process.env.AUTH_AUDIENCE,
      AUTH_JWKS_URL: process.env.AUTH_JWKS_URL,
    }
    const original = globalThis.fetch
    process.env.AUTH_MODE = 'accounts'
    process.env.AUTH_ISSUER = 'https://idp.example.test'
    process.env.AUTH_AUDIENCE = 'express-air'
    process.env.AUTH_JWKS_URL = 'https://idp.example.test/jwks'
    globalThis.fetch = async (input, init) => {
      if (String(input) === 'https://idp.example.test/jwks') {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return original(input, init)
    }
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-accounts-'))
    const file = path.join(dir, 'store.json')
    const { port, close } = await listen(file)
    try {
      const base = `http://127.0.0.1:${port}`
      const locked = await j(`${base}/api/bootstrap`)
      assert.equal(locked.status, 401)
      const open = await j(`${base}/api/readiness`)
      assert.equal(open.status, 200)
      const now = Math.floor(Date.now() / 1000)
      const marcus = signToken(privateKey, {
        iss: 'https://idp.example.test',
        aud: 'express-air',
        exp: now + 600,
        role: 'technician',
        techId: 'tech_marcus',
        name: 'Marcus Hale',
      })
      const viewer = await verifyAccessToken(marcus)
      assert.equal(viewer.techId, 'tech_marcus')
      const boot = await j(`${base}/api/bootstrap`, { headers: { authorization: `Bearer ${marcus}` } })
      assert.equal(boot.status, 200)
      const jobs = boot.body.jobs as { id: string; techId: string }[]
      assert.ok(jobs.every((job) => job.techId === 'tech_marcus'))
      assert.equal(jobs.some((job) => job.id === 'job_helen'), false)
      const officeOnly = await j(`${base}/api/settings`, {
        method: 'PATCH',
        headers: { authorization: `Bearer ${marcus}`, 'content-type': 'application/json' },
        body: JSON.stringify({ zelleContact: 'should-not-save' }),
      })
      assert.equal(officeOnly.status, 403)
      const pay = await j(`${base}/api/pay/demo-ivy`)
      assert.equal(pay.status, 200)
      assert.equal(pay.body.testMode, true)
    } finally {
      globalThis.fetch = original
      clearKeyCache()
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
      await close()
    }
  })

  test('in-app usernames stay off until asked, then a technician only sees their jobs', async () => {
    const officePassword = randomBytes(18).toString('base64url')
    const techPassword = randomBytes(18).toString('base64url')
    const previous = {
      AUTH_MODE: process.env.AUTH_MODE,
      LOCAL_ADMIN_USERNAME: process.env.LOCAL_ADMIN_USERNAME,
      LOCAL_ADMIN_PASSWORD: process.env.LOCAL_ADMIN_PASSWORD,
    }
    process.env.AUTH_MODE = 'local'
    process.env.LOCAL_ADMIN_USERNAME = 'office'
    process.env.LOCAL_ADMIN_PASSWORD = officePassword
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-local-'))
    const file = path.join(dir, 'store.json')
    const { port, close } = await listen(file)
    try {
      const base = `http://127.0.0.1:${port}`
      const locked = await j(`${base}/api/bootstrap`)
      assert.equal(locked.status, 401)
      const office = await j(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'office', password: officePassword }),
      })
      assert.equal(office.status, 200)
      const officeToken = String((office.body as { token?: string }).token ?? '')
      assert.equal(officeToken.length > 20, true)
      const auth = { authorization: `Bearer ${officeToken}`, 'content-type': 'application/json' }
      const created = await j(`${base}/api/auth/accounts`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          username: 'marcus',
          password: techPassword,
          name: 'Marcus Hale',
          role: 'technician',
          techId: 'tech_marcus',
        }),
      })
      assert.equal(created.status, 200)
      assert.equal(JSON.stringify(created.body).includes('passwordHash'), false)
      const tech = await j(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'marcus', password: techPassword }),
      })
      assert.equal(tech.status, 200)
      const techToken = String((tech.body as { token?: string }).token ?? '')
      const boot = await j(`${base}/api/bootstrap`, { headers: { authorization: `Bearer ${techToken}` } })
      assert.equal(boot.status, 200)
      const jobs = boot.body.jobs as { id: string }[]
      assert.equal(jobs.some((job) => job.id === 'job_helen'), false)
      assert.equal(jobs.some((job) => job.id === 'job_jordan'), true)
      assert.equal(JSON.stringify(boot.body).includes('passwordHash'), false)
      const denied = await j(`${base}/api/auth/accounts`, {
        method: 'POST',
        headers: { authorization: `Bearer ${techToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'extra', password: techPassword, name: 'Extra', role: 'technician', techId: 'tech_marcus' }),
      })
      assert.equal(denied.status, 403)
      const officeBoot = await j(`${base}/api/bootstrap`, { headers: { authorization: `Bearer ${officeToken}` } })
      const officeJobs = officeBoot.body.jobs as { id: string }[]
      assert.equal(officeJobs.some((job) => job.id === 'job_helen'), true)
      const raw = readFileSync(file, 'utf8')
      assert.equal(raw.includes(officePassword), false)
      assert.equal(raw.includes(techPassword), false)
      assert.match(raw, /passwordHash/)
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
      await close()
    }
  })

  test('HighLevel send stays off unless a token and the send switch are both set', async () => {
    const payload: CrmPayload = {
      locationId: HIGHLEVEL_LOCATION_ID,
      kind: 'job_completed',
      summary: 'Job marked completed.',
      customerContact: 'suppressed',
      jobId: 'job_camila',
      customerName: 'Camila Sample',
      phone: '(404) 555-0100',
      email: '',
    }
    let called = false
    const held = await highlevel.record(payload, {
      env: {} as NodeJS.ProcessEnv,
      fetchImpl: async () => {
        called = true
        return new Response('no', { status: 500 })
      },
    })
    assert.equal(held.ok, false)
    assert.equal(called, false)
    const urls: string[] = []
    const bodies: string[] = []
    const sent = await highlevel.record(payload, {
      env: { HIGHLEVEL_TOKEN: 'test-token', HIGHLEVEL_SEND: '1' } as NodeJS.ProcessEnv,
      fetchImpl: async (input, init) => {
        urls.push(String(input))
        bodies.push(String(init?.body ?? ''))
        if (String(input).endsWith('/upsert')) {
          return new Response(JSON.stringify({ contact: { id: 'contact_1' } }), { status: 200 })
        }
        return new Response('{}', { status: 200 })
      },
    })
    assert.equal(sent.ok, true)
    assert.deepEqual(urls, [
      'https://services.leadconnectorhq.com/contacts/upsert',
      'https://services.leadconnectorhq.com/contacts/contact_1/notes',
    ])
    assert.equal(urls.some((url) => url.includes('/conversations/') || url.includes('/messages')), false)
    assert.match(bodies[0] ?? '', /do-not-disturb/)
    assert.match(bodies[0] ?? '', new RegExp(HIGHLEVEL_LOCATION_ID))
    assert.equal((bodies[0] ?? '').includes(blocked), false)
  })

  test('postgres document storage round-trips and hides the connection string', async () => {
    const { db, sql, read } = memoryDb()
    const data = createSeed('2026-12-16')
    await writeAppDocument(db, data)
    const loaded = await readAppDocument(db)
    assert.equal(loaded?.settings.zelleContact, ZELLE.tag)
    assert.equal(read()?.jobs.length, data.jobs.length)
    assert.ok(sql.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS app_document')))
    assert.ok(sql.some((statement) => statement.includes('ON CONFLICT')))
    const error = sanitizeDbError(new Error('connect failed postgres://user:secret@db.example:5432/app'))
    assert.equal(error.message.includes('secret'), false)
    assert.match(error.message, /postgres:\/\/redacted/)
  })

  test('an older save without the CRM queue still opens', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-old-'))
    const file = path.join(dir, 'store.json')
    const stale = { ...createSeed('2026-12-16'), crmOutbox: undefined }
    writeFileSync(file, JSON.stringify(stale))
    const { port, close } = await listen(file)
    try {
      const boot = await j(`http://127.0.0.1:${port}/api/bootstrap`)
      assert.ok(Array.isArray(boot.body.crmOutbox))
      const saved = JSON.parse(readFileSync(file, 'utf8')) as StoreData
      assert.ok(Array.isArray(saved.crmOutbox))
    } finally {
      await close()
    }
  })

  test('Store.open keeps jobs in Postgres when DATABASE_URL is set', async (t) => {
    const url = process.env.GOLIVE_TEST_DATABASE_URL
    if (!url) {
      t.skip('Set GOLIVE_TEST_DATABASE_URL to exercise a real database. The app stays on the JSON file until DATABASE_URL is set.')
      return
    }
    await withGoliveDbLock(async () => {
      const db = await openDatabase(url)
      await db.query('DROP TABLE IF EXISTS app_document')
      await db.query('DROP TABLE IF EXISTS schema_migrations')
      await db.end()
      const previous = process.env.DATABASE_URL
      process.env.DATABASE_URL = url
      const dir = mkdtempSync(path.join(tmpdir(), 'eas-pg-'))
      const file = path.join(dir, 'store.json')
      let first: Store | undefined
      let second: Store | undefined
      try {
        first = await Store.open(file)
        await first.setStatus('job_priya', 'completed')
        assert.equal(existsSync(file), false)
        second = await Store.open(file)
        const again = await second.bootstrap()
        const job = again.jobs.find((entry) => entry.id === 'job_priya')
        assert.equal(job?.status, 'completed')
        assert.equal(again.settings.zelleContact, ZELLE.tag)
        assert.ok(again.crmOutbox.some((event) => event.kind === 'job_completed' && event.reason === 'not_configured'))
      } finally {
        await first?.close()
        await second?.close()
        if (previous == null) delete process.env.DATABASE_URL
        else process.env.DATABASE_URL = previous
      }
    })
  })

  test('logo rules keep the real proportions', () => {
    const css = readFileSync(path.join(import.meta.dirname, '../src/styles.css'), 'utf8')
    const logoRule = css.slice(css.indexOf('.logo, .logo-sm'), css.indexOf('.logo-plate'))
    assert.match(logoRule, /width: auto/)
    assert.match(logoRule, /object-fit: contain/)
    assert.match(css, /\.logo-sm \{ height: 34px; \}/)
    assert.match(css, /\.logo \{ height: 46px; \}/)
    assert.match(css, /\.logo-plate \{[^}]*background:\s*#fff/)
    assert.equal(/[^-]width:\s*100%/.test(logoRule), false)
    const workerCopy = ['src/extras.tsx', 'src/ui.tsx', 'src/App.tsx'].map((file) => readFileSync(path.join(import.meta.dirname, '..', file), 'utf8')).join('\n')
    assert.equal(workerCopy.includes('Sign-in and go-live'), false)
    assert.equal(workerCopy.includes('identity provider'), false)
    assert.equal(workerCopy.includes('Real sign-in stays off'), false)
  })
})
