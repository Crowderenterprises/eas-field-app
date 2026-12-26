import assert from 'node:assert/strict'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { REVIEW_URL } from '../shared/brand.ts'
import { techStatement } from '../shared/selectors.ts'
import type { StoreData } from '../shared/types.ts'
import { runAs } from './access.ts'
import { createApp } from './app.ts'
import { outboundPlan } from './highlevelSync.ts'
import { createSeed } from './seed.ts'
import { Store } from './store.ts'

function listen(file: string) {
  const { app, store } = createApp(file)
  const server = app.listen(0, '127.0.0.1')
  return new Promise<{ port: number; store: Store; close: () => Promise<void> }>((resolve) => {
    server.once('listening', () => {
      const port = (server.address() as AddressInfo).port
      resolve({
        port,
        store,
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

function signToken(privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'], payload: Record<string, unknown>) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'google-test', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const signature = createSign('RSA-SHA256').update(`${header}.${body}`).sign(privateKey).toString('base64url')
  return `${header}.${body}.${signature}`
}

describe('crowder decisions', { concurrency: false }, () => {
  test('sample demo stays the default and Google sign-in stays off', async () => {
    const previous = process.env.AUTH_MODE
    delete process.env.AUTH_MODE
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-google-off-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    try {
      const auth = await j(`http://127.0.0.1:${port}/api/auth`)
      assert.equal(auth.body.mode, 'demo')
      const start = await fetch(`http://127.0.0.1:${port}/api/auth/google/start`, { redirect: 'manual' })
      assert.equal(start.status, 503)
      const boot = await j(`http://127.0.0.1:${port}/api/bootstrap`)
      assert.equal((boot.body.settings as { reviewUrl: string }).reviewUrl, REVIEW_URL)
      const catalog = boot.body.catalog as { sample: boolean; name: string }[]
      assert.ok(catalog.every((item) => item.sample))
      assert.ok(catalog.some((item) => item.name === 'Air duct cleaning'))
    } finally {
      if (previous == null) delete process.env.AUTH_MODE
      else process.env.AUTH_MODE = previous
      await close()
    }
  })

  test('Google sign-in allows only an office account, assigns the role, and asks a tech for a full name', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>
    jwk.kid = 'google-test'
    const previous = {
      AUTH_MODE: process.env.AUTH_MODE,
      GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
      GOOGLE_ALLOWED_EMAILS: process.env.GOOGLE_ALLOWED_EMAILS,
    }
    process.env.AUTH_MODE = 'google'
    process.env.GOOGLE_CLIENT_ID = 'google-client-test'
    process.env.GOOGLE_CLIENT_SECRET = 'google-secret-test'
    process.env.GOOGLE_ALLOWED_EMAILS = 'marcus.sample@example.com'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-google-'))
    const file = path.join(dir, 'store.json')
    const store = new Store(file)
    const now = Math.floor(Date.now() / 1000)
    const idToken = signToken(privateKey, {
      iss: 'https://accounts.google.com',
      aud: 'google-client-test',
      exp: now + 600,
      email: 'marcus.sample@example.com',
      email_verified: true,
      name: 'Marcus',
      sub: 'google-marcus',
    })
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input)
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ id_token: idToken }), { status: 200 })
      }
      if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })
      }
      return new Response('no', { status: 500 })
    }
    try {
      await assert.rejects(() => store.finishGoogle('code', 'http://127.0.0.1/callback', fetchImpl), /has not added/)
      await runAs({ role: 'owner', techId: null, name: 'Mr. Crowder', userId: 'user_owner' }, () => store.saveGoogleAllow({
        email: 'marcus.sample@example.com',
        role: 'technician',
        techId: 'tech_marcus',
      }))
      const stranger = signToken(privateKey, {
        iss: 'https://accounts.google.com',
        aud: 'google-client-test',
        exp: now + 600,
        email: 'stranger.sample@example.com',
        email_verified: true,
        name: 'Stranger',
        sub: 'google-stranger',
      })
      await assert.rejects(
        () => store.finishGoogle('code', 'http://127.0.0.1/callback', async (input) => {
          if (String(input) === 'https://oauth2.googleapis.com/token') return new Response(JSON.stringify({ id_token: stranger }), { status: 200 })
          return fetchImpl(input)
        }),
        /has not added|not on the allowed list/,
      )
      const signedIn = await store.finishGoogle('code', 'http://127.0.0.1/callback', fetchImpl)
      assert.equal(signedIn.viewer.role, 'technician')
      assert.equal(signedIn.viewer.techId, 'tech_marcus')
      assert.equal(signedIn.needsName, true)
      assert.ok(signedIn.viewer.userId)
      await runAs(signedIn.viewer, async () => {
        await assert.rejects(() => store.saveOwnName('Marcus'), /full name/)
        const named = await store.saveOwnName('Marcus Hale')
        assert.equal(named.name, 'Marcus Hale')
      })
      await runAs({ ...signedIn.viewer, name: 'Marcus Hale' }, async () => {
        const job = await store.setStatus('job_jordan', 'on_my_way')
        assert.equal(job.recordedByName, 'Marcus Hale')
        assert.equal(job.recordedByUserId, signedIn.viewer.userId)
      })
      const office = await store.finishGoogle('code', 'http://127.0.0.1/callback', fetchImpl)
      assert.equal(office.needsName, false)
      const raw = readFileSync(file, 'utf8')
      assert.equal(raw.includes('google-secret-test'), false)
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

  test('a signed-in technician stamps jobs, and a later pay rule does not rewrite a completed job', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-pay-'))
    const store = new Store(path.join(dir, 'store.json'))
    const before = await store.bootstrap()
    const earned = techStatement(before as unknown as StoreData, 'tech_marcus')?.earned
    await runAs({ role: 'technician', techId: 'tech_marcus', name: 'Marcus Hale', userId: 'user_marcus' }, async () => {
      const photo = await store.addPhoto('job_jordan', {
        kind: 'before',
        label: 'Before',
        dataUrl: 'data:image/png;base64,aaaa',
      })
      assert.equal(photo.recordedByName, 'Marcus Hale')
      assert.equal(photo.recordedByUserId, 'user_marcus')
    })
    await runAs({ role: 'owner', techId: null, name: 'Mr. Crowder', userId: 'user_owner' }, async () => {
      await store.savePayRule('tech_marcus', {
        payMode: 'percent',
        commissionPercent: 10,
        tipsEnabled: true,
        tipSplit: 'tech',
        effectiveDate: '2026-12-26',
        areas: [{ kind: 'zip', value: '30309' }],
      })
      const admin = await store.payAdmin()
      assert.equal(admin.techs.find((tech) => tech.id === 'tech_marcus')?.commissionRate, 0.1)
      assert.equal(admin.payRuleLog.at(-1)?.effectiveDate, '2026-12-26')
      const after = await store.bootstrap()
      assert.equal(techStatement(after as unknown as StoreData, 'tech_marcus')?.earned, earned)
      const job = (after.jobs as StoreData['jobs']).find((entry) => entry.id === 'job_owen')
      assert.equal(job?.payTerms?.commissionRate, 0.3)
      assert.equal(job?.recordedByName, 'Sample office')
    })
    await runAs({ role: 'technician', techId: 'tech_alicia', name: 'Alicia Nguyen', userId: 'user_alicia' }, async () => {
      await assert.rejects(async () => store.payAdmin(), /office handles/)
    })
  })

  test('price book CSV updates the standard book and a job line change stays on that job', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-price-'))
    const store = new Store(path.join(dir, 'store.json'))
    await runAs({ role: 'office', techId: null, name: 'Office', userId: 'user_office' }, async () => {
      const imported = await store.importPriceCsv('category,item,unit,recommended_price\nAir,Air duct cleaning,job,399\nAir,Sample coil rinse,each,45\n')
      assert.equal(imported.updated, 1)
      assert.equal(imported.added, 1)
      const boot = await store.bootstrap()
      const duct = (boot.catalog as StoreData['catalog']).find((item) => item.id === 'cat_duct')
      assert.equal(duct?.price, 399)
      assert.equal(duct?.sample, false)
      const job = (boot.jobs as StoreData['jobs']).find((entry) => entry.id === 'job_jordan')
      assert.equal(job?.lines[0]?.price, 349)
      const changed = await store.updateJobLines('job_jordan', [{ id: job!.lines[0].id, price: 360, quantity: 2 }])
      assert.equal(changed.lines[0].price, 360)
      assert.equal(changed.lines[0].changedFromStandard, true)
      assert.equal(changed.lines.length, 1)
      const custom = await store.updateJobLines('job_jordan', [{ name: 'Sample custom vent seal', price: 25, quantity: 1 }])
      assert.equal(custom.lines.length, 2)
      assert.equal(custom.lines[1].changedFromStandard, true)
      const again = await store.bootstrap()
      assert.equal((again.catalog as StoreData['catalog']).find((item) => item.id === 'cat_duct')?.price, 399)
      assert.equal((again.jobs as StoreData['jobs']).find((entry) => entry.id === 'job_jordan')?.lines[0].price, 360)
    })
  })

  test('HighLevel stays dry-run, maps ids, keeps Mister Brush quiet, and applies webhooks once', async () => {
    const previous = {
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      HIGHLEVEL_WEBHOOK_SECRET: process.env.HIGHLEVEL_WEBHOOK_SECRET,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
    }
    delete process.env.HIGHLEVEL_TOKEN
    delete process.env.HIGHLEVEL_SEND
    delete process.env.HIGHLEVEL_WEBHOOK_SECRET
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-hl-'))
    const file = path.join(dir, 'store.json')
    const { port, store, close } = await listen(file)
    const base = `http://127.0.0.1:${port}`
    try {
      const seed = createSeed('2026-12-16')
      const plan = outboundPlan(seed)
      assert.ok(plan.some((write) => write.kind === 'product'))
      assert.ok(plan.some((write) => write.kind === 'opportunity'))
      assert.ok(plan.some((write) => write.kind === 'appointment'))
      assert.ok(plan.some((write) => write.kind === 'note'))
      assert.ok(plan.some((write) => write.kind === 'tags'))
      const brush = plan.find((write) => write.kind === 'contact' && write.localId === 'cust_camila')
      assert.equal(brush?.body.dnd, true)
      assert.equal(brush?.body.phone, undefined)
      assert.equal(brush?.body.email, undefined)
      assert.equal(plan.some((write) => write.url.includes('/conversations') || write.url.includes('/messages')), false)

      let called = false
      const dry = await runAs({ role: 'owner', techId: null, name: 'Mr. Crowder' }, () => store.syncHighLevel(async () => {
        called = true
        return new Response('no', { status: 500 })
      }))
      assert.equal(dry.mode, 'dry_run')
      assert.equal(called, false)
      const pull = await runAs({ role: 'owner', techId: null, name: 'Mr. Crowder' }, () => store.reconcileHighLevel(async () => {
        called = true
        return new Response('no', { status: 500 })
      }))
      assert.equal(pull.mode, 'dry_run')
      assert.equal(called, false)

      const closed = await j(`${base}/api/highlevel/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'contact', id: 'hl_1', name: 'Jordan Ellis' }),
      })
      assert.equal(closed.status, 503)

      process.env.HIGHLEVEL_WEBHOOK_SECRET = 'hook-secret-test'
      const denied = await j(`${base}/api/highlevel/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-highlevel-secret': 'wrong' },
        body: JSON.stringify({ type: 'contact', id: 'hl_1', name: 'Jordan Ellis', updatedAt: '2026-12-20T12:00:00.000Z' }),
      })
      assert.equal(denied.status, 401)

      const first = await j(`${base}/api/highlevel/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-highlevel-secret': 'hook-secret-test' },
        body: JSON.stringify({
          type: 'contact',
          id: 'hl_jordan',
          eventId: 'evt_jordan_1',
          name: 'Jordan Ellis',
          phone: '(404) 555-0199',
          updatedAt: '2026-12-20T12:00:00.000Z',
        }),
      })
      assert.equal(first.status, 200)
      assert.equal(first.body.duplicate, false)
      const again = await j(`${base}/api/highlevel/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-highlevel-secret': 'hook-secret-test' },
        body: JSON.stringify({
          type: 'contact',
          id: 'hl_jordan',
          eventId: 'evt_jordan_1',
          name: 'Jordan Ellis',
          phone: '(404) 555-0100',
          updatedAt: '2026-12-21T12:00:00.000Z',
        }),
      })
      assert.equal(again.body.duplicate, true)
      const older = await j(`${base}/api/highlevel/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-highlevel-secret': 'hook-secret-test' },
        body: JSON.stringify({
          type: 'contact',
          id: 'hl_jordan',
          eventId: 'evt_jordan_old',
          name: 'Jordan Ellis',
          phone: '(404) 555-0100',
          updatedAt: '2026-12-19T12:00:00.000Z',
        }),
      })
      assert.equal(older.status, 200)
      const boot = await j(`${base}/api/bootstrap`)
      const jordan = (boot.body.customers as { id: string; phone: string }[]).find((customer) => customer.id === 'cust_jordan')
      assert.equal(jordan?.phone, '(404) 555-0199')

      const brushHook = await j(`${base}/api/highlevel/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-highlevel-secret': 'hook-secret-test' },
        body: JSON.stringify({
          type: 'contact',
          id: 'hl_camila',
          eventId: 'evt_camila',
          name: 'Camila Ortiz',
          phone: '(404) 555-0000',
          email: 'camila.ortiz.sample@example.com',
          dnd: true,
          tags: ['mister brush', 'do-not-disturb'],
          updatedAt: '2026-12-22T12:00:00.000Z',
        }),
      })
      assert.equal(brushHook.status, 200)
      const afterBrush = await j(`${base}/api/bootstrap`)
      const camila = (afterBrush.body.customers as { id: string; phone: string; notes: string }[]).find((customer) => customer.id === 'cust_camila')
      assert.equal(camila?.phone, '(404) 555-0104')
      assert.match(camila?.notes ?? '', /Mister Brush/)

      process.env.HIGHLEVEL_TOKEN = 'test-token'
      process.env.HIGHLEVEL_SEND = '1'
      const urls: string[] = []
      const sent = await runAs({ role: 'owner', techId: null, name: 'Mr. Crowder' }, () => store.syncHighLevel(async (input, init) => {
        urls.push(String(input))
        assert.equal(String(init?.body ?? '').includes('/conversations'), false)
        if (String(input).includes('/contacts/upsert')) {
          return new Response(JSON.stringify({ contact: { id: 'remote_contact' } }), { status: 200 })
        }
        return new Response(JSON.stringify({ id: 'remote_row' }), { status: 200 })
      }))
      assert.equal(sent.mode, 'sent')
      assert.ok(sent.sent > 0)
      assert.equal(urls.some((url) => url.includes('/conversations') || url.includes('/messages')), false)
      const second = await runAs({ role: 'owner', techId: null, name: 'Mr. Crowder' }, () => store.syncHighLevel(async (input) => {
        urls.push(`second:${String(input)}`)
        return new Response(JSON.stringify({ id: 'remote_row' }), { status: 200 })
      }))
      assert.equal(second.mode, 'sent')
      const raw = readFileSync(file, 'utf8')
      assert.equal(raw.includes('hook-secret-test'), false)
      assert.equal(raw.includes('test-token'), false)
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
      await close()
    }
  })
})
