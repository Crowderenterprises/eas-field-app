import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, test } from 'node:test'
import { createApp } from './app.ts'
import type { StoreData } from '../shared/types.ts'

const owner = { 'content-type': 'application/json', 'x-demo-role': 'owner' }
const office = { 'content-type': 'application/json', 'x-demo-role': 'office' }
const dispatcher = { 'content-type': 'application/json', 'x-demo-role': 'dispatcher' }
const signPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const photoPng = signPng

type Received = { auth: string; body: Record<string, any> }

async function hook(status = 200) {
  const received: Received[] = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => { raw += chunk })
    req.on('end', () => {
      received.push({ auth: String(req.headers.authorization ?? ''), body: JSON.parse(raw || '{}') })
      res.statusCode = status
      res.end('{}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  return { received, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`, close: () => new Promise<void>((resolve) => server.close(() => resolve())) }
}

const savedEnv: Record<string, string | undefined> = {}
function setEnv(values: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(values)) {
    if (!(key in savedEnv)) savedEnv[key] = process.env[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

const closers: Array<() => Promise<void>> = []
afterEach(async () => {
  while (closers.length) await closers.pop()!()
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

async function startApp() {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'mb-sync-')), 'store.json')
  const { app, store } = createApp(file) as { app: any; store?: any }
  const server: Server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  closers.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
  return { base, store }
}

async function j(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  const text = await res.text()
  let body: any = null
  try { body = JSON.parse(text) } catch { body = text }
  return { status: res.status, body, res }
}

async function boot(base: string) {
  const res = await j(`${base}/api/bootstrap`, { headers: owner })
  assert.equal(res.status, 200)
  return res.body as StoreData & Record<string, any>
}

async function waitFor(check: () => boolean, ms = 8000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return check()
}

function jobsOf(data: StoreData) {
  const mb = data.jobs.find((job) => job.source === 'mister_brush' && job.status === 'scheduled')
  const normal = data.jobs.find((job) => job.source !== 'mister_brush' && job.status === 'scheduled' && !job.doNotMessage)
  assert.ok(mb, 'seed has a scheduled Mister Brush job')
  assert.ok(normal, 'seed has a scheduled normal job')
  return { mb: mb!, normal: normal! }
}

describe('Mister Brush sync feed', () => {
  test('only Mister Brush jobs emit, with the agreed payload shape', async () => {
    const target = await hook()
    closers.push(target.close)
    setEnv({ MB_SYNC_WEBHOOK_URL: target.url, MB_SYNC_WEBHOOK_SECRET: 'test-secret-value', MB_SYNC_RETRY_BASE_MS: '10', MB_SYNC_PHOTO_DEBOUNCE_MS: '300', APP_BASE_URL: undefined })
    const { base } = await startApp()
    const data = await boot(base)
    const { mb, normal } = jobsOf(data)

    // Normal job: on my way, photos, status changes. Nothing should be sent.
    assert.equal((await j(`${base}/api/jobs/${normal.id}/on-my-way`, { method: 'POST', headers: owner, body: '{}' })).status < 500, true)
    await j(`${base}/api/jobs/${normal.id}/status`, { method: 'POST', headers: owner, body: JSON.stringify({ status: 'started' }) })
    await j(`${base}/api/jobs/${normal.id}/photos`, { method: 'POST', headers: owner, body: JSON.stringify({ kind: 'before', dataUrl: photoPng }) })

    // Mister Brush job.
    const omw = await j(`${base}/api/jobs/${mb.id}/on-my-way`, { method: 'POST', headers: owner, body: '{}' })
    assert.ok(omw.status < 300, JSON.stringify(omw.body))
    assert.ok(await waitFor(() => target.received.length >= 1), 'on_my_way event delivered')
    const first = target.received[0]
    assert.equal(first.auth, 'Bearer test-secret-value')
    const body = first.body
    assert.equal(body.type, 'on_my_way')
    assert.equal(body.job.id, mb.id)
    assert.match(body.eventId, /^mbs_/)
    assert.ok(!Number.isNaN(Date.parse(body.occurredAt)))
    assert.deepEqual(Object.keys(body).sort(), ['customer', 'discount', 'eventId', 'invoicePdfUrl', 'items', 'job', 'occurredAt', 'payment', 'photos', 'total', 'type'].sort())
    assert.deepEqual(Object.keys(body.job).sort(), ['date', 'id', 'number', 'status', 'window'])
    assert.match(body.job.number, /^EAS-/)
    assert.deepEqual(Object.keys(body.customer).sort(), ['address', 'name', 'phone'])
    for (const item of body.items) assert.deepEqual(Object.keys(item).sort(), ['name', 'price', 'qty'])
    assert.equal(typeof body.total, 'number')
    assert.equal(typeof body.discount, 'number')

    // Photos are batched into one event.
    for (let i = 0; i < 3; i += 1) {
      const up = await j(`${base}/api/jobs/${mb.id}/photos`, { method: 'POST', headers: owner, body: JSON.stringify({ kind: 'before', dataUrl: photoPng }) })
      assert.ok(up.status < 300, JSON.stringify(up.body))
    }
    assert.ok(await waitFor(() => target.received.some((row) => row.body.type === 'photos_added'), 5000), 'photos_added delivered after debounce')
    await new Promise((resolve) => setTimeout(resolve, 600))
    const photoEvents = target.received.filter((row) => row.body.type === 'photos_added')
    assert.equal(photoEvents.length, 1)
    assert.equal(photoEvents[0].body.photos.length, 3)
    const photoUrl = new URL(photoEvents[0].body.photos[0].url)
    const fetched = await fetch(`${base}${photoUrl.pathname}${photoUrl.search}`)
    assert.equal(fetched.status, 200)
    assert.match(String(fetched.headers.get('content-type')), /^image\//)
    const tampered = await fetch(`${base}${photoUrl.pathname}?exp=${photoUrl.searchParams.get('exp')}&sig=nope`)
    assert.equal(tampered.status, 404)

    for (const row of target.received) assert.equal(row.body.job.id, mb.id, 'no event for a non-Mister Brush job')
    const ids = target.received.map((row) => row.body.eventId)
    assert.equal(new Set(ids).size, ids.length, 'event ids are unique')
  })

  test('a failing webhook never blocks the technician and is logged for the owner only', async () => {
    const target = await hook(500)
    closers.push(target.close)
    setEnv({ MB_SYNC_WEBHOOK_URL: target.url, MB_SYNC_WEBHOOK_SECRET: 'test-secret-value', MB_SYNC_RETRY_BASE_MS: '10', MB_SYNC_PHOTO_DEBOUNCE_MS: '300' })
    const { base } = await startApp()
    const { mb } = jobsOf(await boot(base))
    const started = Date.now()
    const res = await j(`${base}/api/jobs/${mb.id}/status`, { method: 'POST', headers: owner, body: JSON.stringify({ status: 'started' }) })
    assert.ok(res.status < 300, JSON.stringify(res.body))
    assert.ok(Date.now() - started < 2000, 'status change returns without waiting on the webhook')
    assert.ok(await waitFor(() => target.received.length >= 3), 'retried 3 times')
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(target.received.length, 3)
    assert.equal(new Set(target.received.map((row) => row.body.eventId)).size, 1, 'retries reuse the same event id')
    const log = await j(`${base}/api/owner/mb-sync`, { headers: owner })
    assert.equal(log.status, 200)
    assert.equal(log.body.events[0].status, 'failed')
    assert.equal(log.body.events[0].attempts, 3)
    for (const headers of [office, dispatcher]) {
      const denied = await j(`${base}/api/owner/mb-sync`, { headers })
      assert.equal(denied.status, 403)
      const bootOther = await j(`${base}/api/bootstrap`, { headers })
      assert.equal('mbSyncOutbox' in (bootOther.body ?? {}), false)
    }
    const after = await boot(base)
    assert.equal(after.jobs.find((job) => job.id === mb.id)?.status, 'started')
  })

  test('with MB_SYNC_WEBHOOK_URL unset nothing is queued or sent', async () => {
    setEnv({ MB_SYNC_WEBHOOK_URL: undefined })
    const { base } = await startApp()
    const { mb } = jobsOf(await boot(base))
    const res = await j(`${base}/api/jobs/${mb.id}/status`, { method: 'POST', headers: owner, body: JSON.stringify({ status: 'on_my_way' }) })
    assert.ok(res.status < 300)
    const log = await j(`${base}/api/owner/mb-sync`, { headers: owner })
    assert.equal(log.body.enabled, false)
    assert.equal(log.body.events.length, 0)
  })
})
