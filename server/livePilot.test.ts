import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { scopeStore } from './access.ts'
import { nyDateISO, pilotWeekBounds, techCalendarBounds } from '../shared/format.ts'
import { applyImportedAppointments, BLOCKED_CALENDAR_ID, fetchUpcomingAppointments, IMPORT_CALENDARS } from './highlevelImport.ts'
import { createLiveStore, createSeed } from './seed.ts'
import { createApp } from './app.ts'
import { stripePlan } from './stripeCheckout.ts'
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
  const text = await res.text()
  let body: Record<string, unknown> = {}
  try { body = JSON.parse(text) as Record<string, unknown> } catch { body = { text } }
  return { status: res.status, body, text }
}

function restore(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
}

describe('live pilot', { concurrency: false }, () => {
  test('SAMPLE_DATA stays on by default and off starts with only Ben', async () => {
    const previous = process.env.SAMPLE_DATA
    delete process.env.SAMPLE_DATA
    const sample = createSeed('2026-12-26')
    assert.ok(sample.techs.length > 1)
    assert.ok(sample.customers.length > 0)
    assert.ok(sample.jobs.length > 0)
    assert.ok(sample.payments.length > 0)
    process.env.SAMPLE_DATA = 'off'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-live-store-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    try {
      const boot = await j(`http://127.0.0.1:${port}/api/bootstrap`)
      assert.equal(boot.status, 503)
      const live = createLiveStore('2026-12-26')
      assert.equal(live.techs.length, 1)
      assert.equal(live.techs[0].name, 'Ben')
      assert.equal(live.techs[0].id, 'tech_crowder')
      assert.equal(live.customers.length, 0)
      assert.equal(live.jobs.length, 0)
      assert.equal(live.payments.length, 0)
    } finally {
      if (previous == null) delete process.env.SAMPLE_DATA
      else process.env.SAMPLE_DATA = previous
      await close()
    }
  })

  test('Google credentials require sign-in, and sample-off without them shows sign-in not configured', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
      GOOGLE_ALLOWED_EMAILS: process.env.GOOGLE_ALLOWED_EMAILS,
      AUTH_MODE: process.env.AUTH_MODE,
      SESSION_SECRET: process.env.SESSION_SECRET,
      OWNER_GOOGLE_EMAILS: process.env.OWNER_GOOGLE_EMAILS,
    }
    delete process.env.AUTH_MODE
    process.env.GOOGLE_CLIENT_ID = 'google-client-test'
    process.env.GOOGLE_CLIENT_SECRET = 'google-secret-test'
    process.env.GOOGLE_ALLOWED_EMAILS = 'owner.sample@example.com'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-google-required-'))
    const first = await listen(path.join(dir, 'store.json'))
    try {
      const demo = await j(`http://127.0.0.1:${first.port}/api/auth`)
      assert.equal(demo.body.mode, 'demo')
      process.env.AUTH_MODE = 'google'
      process.env.SESSION_SECRET = 'session-secret-test'
      process.env.OWNER_GOOGLE_EMAILS = 'owner.sample@example.com'
      const auth = await j(`http://127.0.0.1:${first.port}/api/auth`)
      assert.equal(auth.body.mode, 'google')
      const boot = await j(`http://127.0.0.1:${first.port}/api/bootstrap`)
      assert.equal(boot.status, 401)
      process.env.SAMPLE_DATA = 'off'
      const liveDir = mkdtempSync(path.join(tmpdir(), 'eas-google-live-'))
      const liveStore = new Store(path.join(liveDir, 'store.json'))
      const { generateKeyPairSync, createSign } = await import('node:crypto')
      const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
      const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>
      jwk.kid = 'google-test'
      const now = Math.floor(Date.now() / 1000)
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'google-test', typ: 'JWT' })).toString('base64url')
      const body = Buffer.from(JSON.stringify({
        iss: 'https://accounts.google.com',
        aud: 'google-client-test',
        exp: now + 600,
        email: 'owner.sample@example.com',
        email_verified: true,
        name: 'Mr. Crowder',
        sub: 'google-owner',
      })).toString('base64url')
      const signature = createSign('RSA-SHA256').update(`${header}.${body}`).sign(privateKey).toString('base64url')
      const signedIn = await liveStore.finishGoogle('code', 'http://127.0.0.1/callback', async (input) => {
        if (String(input) === 'https://oauth2.googleapis.com/token') return new Response(JSON.stringify({ id_token: `${header}.${body}.${signature}` }), { status: 200 })
        if (String(input) === 'https://www.googleapis.com/oauth2/v3/certs') return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })
        return new Response('no', { status: 500 })
      })
      assert.equal(signedIn.viewer.role, 'owner')
      assert.equal(signedIn.viewer.techId, 'tech_crowder')
      delete process.env.SAMPLE_DATA
    } finally {
      await first.close()
    }
    delete process.env.GOOGLE_CLIENT_ID
    delete process.env.GOOGLE_CLIENT_SECRET
    process.env.SAMPLE_DATA = 'off'
    const second = await listen(path.join(dir, 'locked.json'))
    try {
      const auth = await j(`http://127.0.0.1:${second.port}/api/auth`)
      assert.equal(auth.body.mode, 'unconfigured')
      const boot = await j(`http://127.0.0.1:${second.port}/api/bootstrap`)
      assert.equal(boot.status, 503)
      assert.equal(boot.body.error, 'Sign-in not configured')
      const page = await fetch(`http://127.0.0.1:${second.port}/today`)
      if (page.status === 503) assert.match(await page.text(), /Sign-in not configured/)
    } finally {
      restore(previous)
      await second.close()
    }
  })

  test('live Stripe keys stay refused unless LIVE_PAYMENTS=1, and a live webhook secret can mark a job paid', async () => {
    const previous = {
      LIVE_PAYMENTS: process.env.LIVE_PAYMENTS,
      STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
      STRIPE_PUBLISHABLE_KEY: process.env.STRIPE_PUBLISHABLE_KEY,
      STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
    }
    delete process.env.LIVE_PAYMENTS
    assert.equal(stripePlan({ STRIPE_SECRET_KEY: 'sk_live_not_real', STRIPE_PUBLISHABLE_KEY: 'pk_live_not_real' }).mode, 'local')
    assert.equal(stripePlan({ LIVE_PAYMENTS: '1', STRIPE_SECRET_KEY: 'sk_live_not_real', STRIPE_PUBLISHABLE_KEY: 'pk_live_not_real' }).mode, 'stripe_live')
    assert.equal(stripePlan({ LIVE_PAYMENTS: '1', STRIPE_SECRET_KEY: 'rk_live_not_real', STRIPE_PUBLISHABLE_KEY: 'pk_live_not_real' }).liveCharges, true)
    process.env.LIVE_PAYMENTS = '1'
    process.env.STRIPE_SECRET_KEY = 'sk_live_not_real'
    process.env.STRIPE_PUBLISHABLE_KEY = 'pk_live_not_real'
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_live_not_a_real_secret'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-live-hook-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    try {
      await j(`http://127.0.0.1:${port}/api/jobs/job_helen/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signatureName: 'Helen Cho', signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }) })
      const event = {
        type: 'charge.succeeded',
        livemode: true,
        data: {
          object: {
            id: 'ch_live_helen',
            livemode: true,
            amount: 47800,
            created: Math.floor(Date.now() / 1000),
            description: 'EAS-helen',
            payment_intent: 'pi_live_helen',
            payment_method_details: { type: 'card_present', card_present: { brand: 'visa', last4: '4242', funding: 'debit' } },
          },
        },
      }
      const payload = JSON.stringify(event)
      const timestamp = Math.floor(Date.now() / 1000)
      const signature = createHmac('sha256', 'whsec_live_not_a_real_secret').update(`${timestamp}.${payload}`).digest('hex')
      const sent = await j(`http://127.0.0.1:${port}/api/stripe/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': `t=${timestamp},v1=${signature}` },
        body: payload,
      })
      assert.equal(sent.status, 200)
      assert.equal(sent.body.matched, true)
      assert.equal(sent.body.jobId, 'job_helen')
      const boot = await j(`http://127.0.0.1:${port}/api/bootstrap`)
      const payment = (boot.body.payments as { reference: string; jobId: string }[]).find((row) => row.reference === 'pi_live_helen' || row.reference === 'ch_live_helen')
      assert.equal(payment?.jobId, 'job_helen')
    } finally {
      restore(previous)
      await close()
    }
  })

  test('live restricted key and live webhook secret match a card_present payment', async () => {
    const previous = {
      LIVE_PAYMENTS: process.env.LIVE_PAYMENTS,
      STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
      STRIPE_LIVE_SECRET_KEY: process.env.STRIPE_LIVE_SECRET_KEY,
      STRIPE_LIVE_WEBHOOK_SECRET: process.env.STRIPE_LIVE_WEBHOOK_SECRET,
      STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
    }
    process.env.LIVE_PAYMENTS = '1'
    delete process.env.STRIPE_SECRET_KEY
    process.env.STRIPE_LIVE_SECRET_KEY = 'rk_live_not_real'
    process.env.STRIPE_LIVE_WEBHOOK_SECRET = 'whsec_live_dedicated_not_real'
    delete process.env.STRIPE_WEBHOOK_SECRET
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-live-dedicated-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    try {
      await j(`http://127.0.0.1:${port}/api/jobs/job_helen/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signatureName: 'Helen Cho', signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }) })
      const event = {
        type: 'payment_intent.succeeded',
        livemode: true,
        data: {
          object: {
            id: 'pi_live_dedicated',
            livemode: true,
            amount: 47800,
            amount_received: 47800,
            created: Math.floor(Date.now() / 1000),
            description: 'EAS-helen | Helen Cho | Air duct cleaning | 12/26',
            metadata: {},
            payment_method_details: { type: 'card_present', card_present: { brand: 'visa', last4: '4242', funding: 'credit' } },
          },
        },
      }
      const payload = JSON.stringify(event)
      const timestamp = Math.floor(Date.now() / 1000)
      const signature = createHmac('sha256', 'whsec_live_dedicated_not_real').update(`${timestamp}.${payload}`).digest('hex')
      const sent = await j(`http://127.0.0.1:${port}/api/stripe/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': `t=${timestamp},v1=${signature}` },
        body: payload,
      })
      assert.equal(sent.status, 200)
      assert.equal(sent.body.matched, true)
      assert.equal(sent.body.jobId, 'job_helen')
    } finally {
      restore(previous)
      await close()
    }
  })

  test('sample off keeps a technician on last week, this week, and next week', () => {
    const previous = process.env.SAMPLE_DATA
    process.env.SAMPLE_DATA = 'off'
    try {
      const today = nyDateISO()
      const bounds = techCalendarBounds(today)
      assert.equal(pilotWeekBounds('2026-12-26').start, '2026-12-14')
      assert.equal(pilotWeekBounds('2026-12-26').end, '2026-12-27')
      assert.equal(techCalendarBounds('2026-12-26').start, '2026-12-14')
      assert.equal(techCalendarBounds('2026-12-26').end, '2027-01-03')
      const data = createSeed(today)
      const mine = data.jobs.find((job) => job.techId === 'tech_devin')
      assert.ok(mine)
      const outside = { ...mine, id: 'job_old', date: '2020-01-06' }
      const nextWeek = { ...mine, id: 'job_next', date: bounds.end }
      const tooFar = { ...mine, id: 'job_far', date: '2027-06-01' }
      data.jobs.push(outside, nextWeek, tooFar)
      const scoped = scopeStore(data, { role: 'technician', techId: 'tech_devin', name: 'Devin Brooks' })
      assert.equal(scoped.jobs.some((job) => job.id === 'job_old'), false)
      assert.equal(scoped.jobs.some((job) => job.id === 'job_far'), false)
      assert.equal(scoped.jobs.some((job) => job.id === 'job_next'), true)
      assert.equal(scoped.jobs.every((job) => job.techId === 'tech_devin' && job.date >= bounds.start && job.date <= bounds.end), true)
    } finally {
      if (previous == null) delete process.env.SAMPLE_DATA
      else process.env.SAMPLE_DATA = previous
    }
  })

  test('HighLevel import reads only the allowed calendars, skips the blocked calendar, and is idempotent', async () => {
    const previous = {
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
    }
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    delete process.env.HIGHLEVEL_SEND
    const requested: string[] = []
    const start = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input)
      requested.push(url)
      assert.equal(url.includes(BLOCKED_CALENDAR_ID), false)
      assert.notEqual(init?.method, 'POST')
      assert.notEqual(init?.method, 'PUT')
      if (url.includes('/calendars/events')) {
        const calendarId = new URL(url).searchParams.get('calendarId')
        if (calendarId === 'CNxLh9BFTMyTKqOI1mZh') {
          return new Response(JSON.stringify({
            events: [{ id: 'appt_dryer', calendarId, contactId: 'contact_dryer', startTime: start, endTime: start, title: 'Dryer' }],
          }), { status: 200 })
        }
        if (calendarId === 'wEAEErenKMTa4CU0Z6ae') {
          return new Response(JSON.stringify({
            events: [{ id: 'appt_brush', calendarId, contactId: 'contact_brush', startTime: start, endTime: start, title: 'Brush' }],
          }), { status: 200 })
        }
        return new Response(JSON.stringify({ events: [] }), { status: 200 })
      }
      if (url.includes('/contacts/contact_dryer')) {
        return new Response(JSON.stringify({ contact: { id: 'contact_dryer', name: 'Dryer Customer', phone: '4045550100', email: 'dryer@example.com', tags: [] } }), { status: 200 })
      }
      if (url.includes('/contacts/contact_brush')) {
        return new Response(JSON.stringify({ contact: { id: 'contact_brush', name: 'Brush Customer', phone: '4045550101', email: 'brush@example.com', tags: ['mister brush'] } }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    }
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-hl-import-'))
    const store = new Store(path.join(dir, 'store.json'))
    try {
      const pulled = await fetchUpcomingAppointments(process.env, fetchImpl)
      assert.equal(pulled.requested.some((url) => url.includes(BLOCKED_CALENDAR_ID)), false)
      assert.deepEqual(IMPORT_CALENDARS.map((calendar) => calendar.id).sort(), [
        '04TUmQ40zQ6XLv8jKJkw',
        '3sxeoDNEVED11Veg7SZC',
        'CNxLh9BFTMyTKqOI1mZh',
        'r3rZ6Zr0bDJHxKNk2vcH',
        'wEAEErenKMTa4CU0Z6ae',
        'wndZ45o0L2YaCMdSUlnZ',
      ].sort())
      const first = await store.importHighLevel(fetchImpl)
      assert.equal(first.created, 2)
      const second = await store.importHighLevel(fetchImpl)
      assert.equal(second.created, 0)
      const boot = await store.bootstrap()
      const jobs = (boot.jobs as { id: string; source: string; lines: { price: number }[] }[]).filter((job) => job.id.startsWith('job_hl_'))
      assert.equal(jobs.length, 2)
      const brush = jobs.find((job) => job.source === 'mister_brush')
      assert.ok(brush)
      const dryer = jobs.find((job) => job.source === 'direct')
      assert.equal(dryer?.lines[0].price, 69)
      const customer = (boot.customers as { name: string; notes: string; phone: string; email?: string }[]).find((row) => row.name === 'Brush Customer')
      assert.match(customer?.notes ?? '', /Mister Brush - do not text/)
      assert.equal(customer?.phone, '4045550101')
      assert.equal(customer?.email, '')
      assert.equal(requested.some((url) => url.includes(BLOCKED_CALENDAR_ID)), false)
      const blockedOnly = applyImportedAppointments(createSeed('2026-12-26'), [{
        id: 'appt_blocked',
        calendarId: BLOCKED_CALENDAR_ID,
        contactId: 'contact_blocked',
        startTime: start,
      }], new Map())
      assert.equal(blockedOnly.created, 0)
    } finally {
      restore(previous)
    }
  })
})
