import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { AddressInfo } from 'node:net'
import { BRAND, ZELLE } from '../shared/brand.ts'
import { buildPreviews, reviewPreview } from '../shared/preview.ts'
import { techStatement } from '../shared/selectors.ts'
import { shiftStore } from '../shared/shift.ts'
import { createApp } from './app.ts'
import { highlevel } from './adapters.ts'
import { createSeed } from './seed.ts'

function seedRate(data: ReturnType<typeof createSeed>, techId: string) {
  return data.techs.find((tech) => tech.id === techId)?.commissionRate
}

test('sample money matches the commission rules', () => {
  const data = createSeed('2026-12-16')
  const marcus = techStatement(data, 'tech_marcus')
  const alicia = techStatement(data, 'tech_alicia')
  const devin = techStatement(data, 'tech_devin')
  assert.ok(marcus && alicia && devin)
  assert.equal(marcus.earned, 210.75)
  assert.equal(marcus.balance, 130.75)
  assert.equal(alicia.earned, 65.7)
  assert.equal(alicia.balance, 25.7)
  assert.equal(devin.balance, 19.35)
  assert.equal(marcus.tips, 35)
  assert.equal(seedRate(data, 'tech_marcus'), 0.3)
  assert.equal(seedRate(data, 'tech_alicia'), 0.3)
  assert.equal(seedRate(data, 'tech_devin'), 0.3)
})

test('the sample week stays centered on today', () => {
  const data = createSeed('2026-12-16')
  const before = data.jobs.find((job) => job.id === 'job_jordan')!.date
  assert.equal(before, '2026-12-16')
  assert.equal(shiftStore(data, '2026-12-17'), true)
  assert.equal(data.jobs.find((job) => job.id === 'job_jordan')!.date, '2026-12-17')
  assert.equal(shiftStore(data, '2026-12-17'), false)
})

test('zelle uses the business tag and drops stored placeholders', async () => {
  const seeded = createSeed('2026-12-16')
  assert.equal(seeded.settings.zelleName, ZELLE.name)
  assert.equal(seeded.settings.zelleContact, ZELLE.tag)
  assert.equal(seeded.settings.zelleMemo, ZELLE.memo)
  const blocked = ['enterprisescrowder', 'gmail.com'].join('@')
  assert.equal(JSON.stringify(seeded).includes(blocked), false)
  assert.equal(JSON.stringify(seeded).includes('Placeholder'), false)

  const dir = mkdtempSync(path.join(tmpdir(), 'eas-zelle-'))
  const staleFile = path.join(dir, 'stale.json')
  const stale = createSeed('2026-12-16')
  stale.settings.zelleName = BRAND.legalName
  stale.settings.zelleContact = blocked
  stale.settings.zelleMemo = 'Placeholder. Confirm this is the Zelle ID on the bank account before real use.'
  writeFileSync(staleFile, JSON.stringify(stale))

  const phoneFile = path.join(dir, 'phone.json')
  const phone = createSeed('2026-12-16')
  phone.settings.zelleContact = BRAND.phone
  phone.settings.zelleName = BRAND.legalName
  writeFileSync(phoneFile, JSON.stringify(phone))

  const customFile = path.join(dir, 'custom.json')
  const custom = createSeed('2026-12-16')
  custom.settings.zelleName = 'Front desk'
  custom.settings.zelleContact = 'front-desk-tag'
  custom.settings.zelleMemo = 'Ask the office before marking this paid.'
  writeFileSync(customFile, JSON.stringify(custom))

  async function boot(file: string) {
    const { app } = createApp(file)
    const server = app.listen(0, '127.0.0.1')
    await new Promise((resolve) => server.once('listening', resolve))
    const port = (server.address() as AddressInfo).port
    try {
      return await j(`http://127.0.0.1:${port}/api/bootstrap`)
    } finally {
      await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve(null))))
    }
  }

  const fromEmail = await boot(staleFile)
  const emailSettings = fromEmail.body.settings as { zelleName: string; zelleContact: string; zelleMemo: string }
  assert.equal(emailSettings.zelleName, ZELLE.name)
  assert.equal(emailSettings.zelleContact, ZELLE.tag)
  assert.equal(emailSettings.zelleMemo, ZELLE.memo)
  assert.equal(JSON.stringify(fromEmail.body).includes(blocked), false)
  const stored = JSON.parse(readFileSync(staleFile, 'utf8')) as { settings: { zelleContact: string } }
  assert.equal(stored.settings.zelleContact, ZELLE.tag)

  const fromPhone = await boot(phoneFile)
  const phoneSettings = fromPhone.body.settings as { zelleContact: string; zelleName: string }
  assert.equal(phoneSettings.zelleContact, ZELLE.tag)
  assert.equal(phoneSettings.zelleName, ZELLE.name)

  const fromCustom = await boot(customFile)
  const customSettings = fromCustom.body.settings as { zelleName: string; zelleContact: string; zelleMemo: string }
  assert.equal(customSettings.zelleName, 'Front desk')
  assert.equal(customSettings.zelleContact, 'front-desk-tag')
  assert.equal(customSettings.zelleMemo, 'Ask the office before marking this paid.')

  const { base, close } = await withServer()
  try {
    const rejected = await j(`${base}/api/settings`, {
      method: 'PATCH',
      body: JSON.stringify({ zelleContact: blocked }),
    })
    assert.equal(rejected.status, 400)
    const bootNow = await j(`${base}/api/bootstrap`)
    const live = bootNow.body.settings as { zelleContact: string }
    assert.equal(live.zelleContact, ZELLE.tag)
    assert.equal(JSON.stringify(bootNow.body).includes(blocked), false)
  } finally {
    await close()
  }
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

    const signPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    await j(`${base}/api/jobs/job_helen/sign`, { method: 'POST', body: JSON.stringify({ signatureName: 'Helen Cho', signatureDataUrl: signPng }) })
    await j(`${base}/api/jobs/job_jordan/sign`, { method: 'POST', body: JSON.stringify({ signatureName: 'Jordan Ellis', signatureDataUrl: signPng }) })
    await j(`${base}/api/jobs/job_camila/sign`, { method: 'POST', body: JSON.stringify({ signatureName: 'Camila Ortiz', signatureDataUrl: signPng }) })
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
      headers: { 'x-demo-role': 'owner' },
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

    const signed = await j(`${base}/api/pay/demo-ivy/sign`, {
      method: 'POST',
      body: JSON.stringify({
        signatureName: 'Ivy Chen',
        signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      }),
    })
    assert.equal(signed.status, 200)

    const paid = await j(`${base}/api/pay/demo-ivy`, {
      method: 'POST',
      body: JSON.stringify({ method: 'apple_pay', outcome: 'succeeded', tip: 0, last4: '', funding: 'debit' }),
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
