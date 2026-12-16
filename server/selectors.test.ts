import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { AddressInfo } from 'node:net'
import { BRAND } from '../shared/brand.ts'
import { buildPreviews, reviewPreview } from '../shared/preview.ts'
import { techStatement } from '../shared/selectors.ts'
import { shiftStore } from '../shared/shift.ts'
import { createApp } from './app.ts'
import { highlevel } from './adapters.ts'
import { createSeed } from './seed.ts'

test('sample money matches the commission rules', () => {
  const data = createSeed('2026-12-16')
  const marcus = techStatement(data, 'tech_marcus')
  const alicia = techStatement(data, 'tech_alicia')
  const devin = techStatement(data, 'tech_devin')
  assert.ok(marcus && alicia && devin)
  assert.equal(marcus.earned, 210.75)
  assert.equal(marcus.balance, 130.75)
  assert.equal(alicia.earned, 61.32)
  assert.equal(alicia.balance, 21.32)
  assert.equal(devin.balance, 16.13)
  assert.equal(marcus.tips, 35)
})

test('the sample week stays centered on today', () => {
  const data = createSeed('2026-12-16')
  const before = data.jobs.find((job) => job.id === 'job_jordan')!.date
  assert.equal(before, '2026-12-16')
  assert.equal(shiftStore(data, '2026-12-17'), true)
  assert.equal(data.jobs.find((job) => job.id === 'job_jordan')!.date, '2026-12-17')
  assert.equal(shiftStore(data, '2026-12-17'), false)
})

test('customer messages only use the business email', () => {
  const preview = buildPreviews(129, 'https://demo.local/pay/abc')
  assert.match(preview.sms, /\(470\) 470-4078/)
  assert.match(preview.emailFrom, /support@expressairsolutions\.com/)
  assert.equal(preview.emailFrom.includes('@'), true)
  assert.equal(preview.emailBody.includes(BRAND.email), true)
  assert.equal(reviewPreview('email', 'Owen Grant', 'https://example.com/express-air-review-test').includes(BRAND.email), true)
  const data = createSeed('2026-12-16')
  for (const customer of data.customers) assert.match(customer.email, /@example\.com$/)
})

test('adapters do not touch the network', async () => {
  const original = globalThis.fetch
  globalThis.fetch = () => {
    throw new Error('network')
  }
  try {
    const result = await highlevel.pushContact({ name: 'Sample', phone: '(404) 555-0100' })
    assert.deepEqual(result, { ok: false, reason: 'not_configured' })
  } finally {
    globalThis.fetch = original
  }
})

async function withServer() {
  const dir = mkdtempSync(path.join(tmpdir(), 'eas-'))
  const { app } = createApp(path.join(dir, 'store.json'))
  const server = app.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  const port = (server.address() as AddressInfo).port
  const base = `http://127.0.0.1:${port}`
  return {
    base,
    async close() {
      await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve(null))))
    },
  }
}

async function j(url: string, init?: RequestInit) {
  const res = await fetch(url, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  })
  const body = (await res.json()) as { error?: string } & Record<string, unknown>
  return { status: res.status, body }
}

test('payment flows stay inside the demo', async () => {
  const { base, close } = await withServer()
  try {
    const health = await j(`${base}/api/health`)
    assert.equal(health.status, 200)

    const boot = await j(`${base}/api/bootstrap`)
    const jobs = boot.body.jobs as { id: string; customerId: string }[]
    const helen = jobs.find((job) => job.id === 'job_helen')
    assert.ok(helen)

    const decline = await j(`${base}/api/jobs/job_helen/payments/tap`, {
      method: 'POST',
      body: JSON.stringify({ outcome: 'declined', amount: 100, tip: 0 }),
    })
    assert.equal(decline.status, 200)
    assert.equal((decline.body.money as { state: string }).state, 'unpaid')

    const tap = await j(`${base}/api/jobs/job_helen/payments/tap`, {
      method: 'POST',
      body: JSON.stringify({ outcome: 'succeeded', amount: 200, tip: 10 }),
    })
    assert.equal(tap.status, 200)
    assert.equal((tap.body.money as { state: string; balance: number }).state, 'partial')
    assert.equal((tap.body.money as { balance: number }).balance, 278)

    const tooMuch = await j(`${base}/api/jobs/job_helen/payments/tap`, {
      method: 'POST',
      body: JSON.stringify({ outcome: 'succeeded', amount: 9999, tip: 0 }),
    })
    assert.equal(tooMuch.status, 400)

    const zelle = await j(`${base}/api/jobs/job_jordan/payments/zelle`, {
      method: 'POST',
      body: JSON.stringify({ amount: 100, tip: 5 }),
    })
    assert.equal(zelle.status, 200)
    const pendingId = (zelle.body.payment as { id: string }).id
    const confirmed = await j(`${base}/api/payments/${pendingId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ action: 'confirm' }),
    })
    assert.equal((confirmed.body.money as { state: string }).state, 'partial')

    const blocked = await j(`${base}/api/jobs/job_camila/links`, { method: 'POST', body: '{}' })
    assert.equal(blocked.status, 200)
    const camilaToken = (blocked.body as { token: string }).token
    const dnd = await j(`${base}/api/links/${camilaToken}/sent`, {
      method: 'POST',
      body: JSON.stringify({ via: 'sms' }),
    })
    assert.equal(dnd.status, 400)
    assert.match(String(dnd.body.error), /Mister Brush/)

    const ivy = await j(`${base}/api/pay/demo-ivy`, {
      method: 'POST',
      body: JSON.stringify({ method: 'apple_pay', outcome: 'succeeded', tip: 0, number: '4242424242424242' }),
    })
    assert.equal(ivy.status, 400)

    const paid = await j(`${base}/api/pay/demo-ivy`, {
      method: 'POST',
      body: JSON.stringify({ method: 'apple_pay', outcome: 'succeeded', tip: 0, last4: '' }),
    })
    assert.equal(paid.status, 200)
    assert.equal((paid.body.view as { state: string }).state, 'paid')

    const status = await j(`${base}/api/jobs/job_priya/status`, {
      method: 'POST',
      body: JSON.stringify({ status: 'started' }),
    })
    assert.equal(status.status, 200)

    const again = await j(`${base}/api/bootstrap`)
    const activity = again.body.activity as { text: string }[]
    assert.ok(activity.some((item) => item.text.includes('No text was sent') || item.text.includes('No card was charged')))
  } finally {
    await close()
  }
})
