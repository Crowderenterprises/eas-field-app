import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { Store } from './store.ts'

const signPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

type Sent = { type?: string; toNumber?: string; emailTo?: string; message?: string; html?: string }
const bodyOf = (row: Sent) => `${row.message ?? ''} ${row.html ?? ''}`

async function setup(name: string, contact: { phone: string; email: string; tags?: string[]; dnd?: boolean }) {
  const previous = {
    SAMPLE_DATA: process.env.SAMPLE_DATA,
    HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
    HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
    HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
    DATABASE_URL: process.env.DATABASE_URL,
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    STRIPE_PUBLISHABLE_KEY: process.env.STRIPE_PUBLISHABLE_KEY,
  }
  process.env.SAMPLE_DATA = 'off'
  delete process.env.DATABASE_URL
  process.env.HIGHLEVEL_SEND = '1'
  process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
  process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
  const dir = mkdtempSync(path.join(tmpdir(), `eas-${name}-`))
  const store = new Store(path.join(dir, 'store.json'))
  const sent: Sent[] = []
  const original = globalThis.fetch
  let payToken = ''
  let amountCents = 0
  const contactBody = { id: 'contact_both', name: 'Both Channels', phone: contact.phone, email: contact.email, tags: contact.tags ?? [], dnd: contact.dnd ?? false }
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/conversations/messages')) {
      sent.push(JSON.parse(String(init?.body ?? '{}')) as Sent)
      return new Response(JSON.stringify({ messageId: 'msg_both', status: 'pending' }), { status: 201 })
    }
    if (url === 'https://api.stripe.com/v1/customers' && init?.method === 'POST') return new Response(JSON.stringify({ id: 'cus_both', livemode: false }), { status: 200 })
    if (url === 'https://api.stripe.com/v1/checkout/sessions' && init?.method === 'POST') {
      payToken = new URLSearchParams(String(init.body ?? '')).get('metadata[payToken]') ?? ''
      amountCents = Number(((await store.bootstrap()).jobs.find((entry) => entry.id.startsWith('job_hl_'))?.lines.reduce((sum, line) => sum + line.price * (line.quantity || 1), 0) ?? 0).toFixed(2)) * 100
      amountCents = Math.round(amountCents)
      return new Response(JSON.stringify({ id: 'cs_test_both', url: 'https://checkout.stripe.com/c/pay/cs_test_both', livemode: false }), { status: 200 })
    }
    if (url.startsWith('https://api.stripe.com/v1/checkout/sessions/cs_test_both')) {
      return new Response(JSON.stringify({
        livemode: false,
        payment_status: 'paid',
        amount_total: amountCents,
        metadata: { payToken },
        payment_intent: { id: 'pi_test_both', status: 'succeeded', payment_method: { type: 'card', card: { brand: 'visa', last4: '4242', funding: 'debit', wallet: null } } },
      }), { status: 200 })
    }
    if (url.includes('/calendars/events')) {
      const calendarId = new URL(url).searchParams.get('calendarId')
      if (calendarId === 'CNxLh9BFTMyTKqOI1mZh') {
        const start = new Date(Date.now() + 60 * 60 * 1000).toISOString()
        return new Response(JSON.stringify({ events: [{ id: 'appt_both', calendarId, contactId: 'contact_both', startTime: start, endTime: start, title: 'TEST Both' }] }), { status: 200 })
      }
      return new Response(JSON.stringify({ events: [] }), { status: 200 })
    }
    if (url.includes('/contacts/contact_both')) return new Response(JSON.stringify({ notes: [], contact: contactBody }), { status: 200 })
    if (url.includes('/medias/')) return new Response(JSON.stringify({ files: [], id: 'folder_1', url: 'https://files.example.test/invoice.pdf', fileId: 'file_1' }), { status: 200 })
    return new Response('{}', { status: 404 })
  }) as typeof fetch
  await store.importHighLevel(globalThis.fetch)
  const boot = await store.bootstrap()
  const job = boot.jobs.find((entry) => entry.id.startsWith('job_hl_'))
  assert.ok(job)
  const restore = () => {
    globalThis.fetch = original
    for (const [key, value] of Object.entries(previous)) {
      if (value == null) delete process.env[key]
      else process.env[key] = value
    }
  }
  return { store, job: job!, sent, restore }
}

describe('customer messages go by text and email', { concurrency: false }, () => {
  test('a pay link goes by both text and email when the customer has both', async () => {
    const { store, job, sent, restore } = await setup('paylink-both', { phone: '4045550111', email: 'both@example.com' })
    try {
      await store.signJob(job.id, { signatureName: 'Both Channels', signatureDataUrl: signPng })
      const result = await store.sendPayLink(job.id, 'http://127.0.0.1:9')
      assert.equal(result.texted, true)
      assert.equal(result.emailed, true)
      assert.deepEqual(sent.map((row) => row.type), ['SMS', 'Email'])
      assert.equal(sent[1]?.emailTo, 'both@example.com')
      assert.match(result.detail, /texted/)
      assert.match(result.detail, /emailed/)
    } finally {
      restore()
    }
  })

  test('a pay link goes by email only when the customer has no phone', async () => {
    const { store, job, sent, restore } = await setup('paylink-email', { phone: '', email: 'only@example.com' })
    try {
      await store.signJob(job.id, { signatureName: 'Both Channels', signatureDataUrl: signPng })
      const result = await store.sendPayLink(job.id, 'http://127.0.0.1:9')
      assert.equal(result.texted, false)
      assert.equal(result.emailed, true)
      assert.deepEqual(sent.map((row) => row.type), ['Email'])
    } finally {
      restore()
    }
  })

  test('the Zelle receipt goes by both text and email', async () => {
    const { store, job, sent, restore } = await setup('zelle-both', { phone: '4045550111', email: 'both@example.com' })
    try {
      await store.signJob(job.id, { signatureName: 'Both Channels', signatureDataUrl: signPng })
      await store.receiveZelle(job.id, {})
      await store.flushBackground()
      assert.deepEqual(sent.map((row) => row.type).sort(), ['Email', 'SMS'])
    } finally {
      restore()
    }
  })

  test('a successful card payment sends a receipt by text and email, once', async () => {
    const { store, job, sent, restore } = await setup('card-receipt', { phone: '4045550111', email: 'both@example.com' })
    process.env.STRIPE_SECRET_KEY = ['sk', 'test', 'not-a-real-secret'].join('_')
    process.env.STRIPE_PUBLISHABLE_KEY = ['pk', 'test', 'not-a-real-key'].join('_')
    try {
      await store.signJob(job.id, { signatureName: 'Both Channels', signatureDataUrl: signPng })
      const link = await store.ensureLink(job.id)
      const token = (link as { token?: string; link?: { token: string } }).token ?? (link as { link?: { token: string } }).link?.token
      assert.ok(token)
      await store.startCheckout(token!, { tip: 0 }, 'http://127.0.0.1:9')
      const done = await store.completeCheckout(token!, 'cs_test_both')
      assert.equal(done.paid, true)
      await store.flushBackground()
      const receipts = sent.filter((row) => /we received your card payment/.test(bodyOf(row)))
      assert.deepEqual(receipts.map((row) => row.type).sort(), ['Email', 'SMS'])
      await store.completeCheckout(token!, 'cs_test_both')
      await store.flushBackground()
      assert.equal(sent.filter((row) => /we received your card payment/.test(bodyOf(row))).length, 2)
    } finally {
      restore()
    }
  })

  // Owner decision (Dec 30, 2026): Mister Brush customers get the paid invoice after a Stripe payment.
  test('a Mister Brush customer gets the paid invoice after a card payment', async () => {
    const { store, job, sent, restore } = await setup('card-receipt-mb', { phone: '4045550111', email: 'both@example.com', tags: ['mister brush'] })
    process.env.STRIPE_SECRET_KEY = ['sk', 'test', 'not-a-real-secret'].join('_')
    process.env.STRIPE_PUBLISHABLE_KEY = ['pk', 'test', 'not-a-real-key'].join('_')
    try {
      await store.signJob(job.id, { signatureName: 'Both Channels', signatureDataUrl: signPng })
      const link = await store.ensureLink(job.id)
      const token = (link as { token?: string; link?: { token: string } }).token ?? (link as { link?: { token: string } }).link?.token
      assert.ok(token)
      await store.startCheckout(token!, { tip: 0 }, 'http://127.0.0.1:9').catch(() => undefined)
      await store.completeCheckout(token!, 'cs_test_both').catch(() => undefined)
      await store.flushBackground()
      assert.equal(sent.filter((row) => /we received your card payment/.test(bodyOf(row))).length, 2)
    } finally {
      restore()
    }
  })
})
