import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { runAs } from './access.ts'
import { Store } from './store.ts'

const signPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const MB_CALENDAR = 'wEAEErenKMTa4CU0Z6ae'
const DIRECT_CALENDAR = 'CNxLh9BFTMyTKqOI1mZh'

type Contact = { id: string; name: string; phone: string; email: string; tags: string[]; dnd: boolean; dndSettings?: Record<string, { status: string; message?: string }> }
type Call = { method: string; url: string; body: Record<string, unknown> }

async function setup(name: string, opts: { misterBrush: boolean; email?: string; dnd?: boolean }) {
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
  process.env.STRIPE_SECRET_KEY = ['sk', 'test', 'not-a-real-secret'].join('_')
  process.env.STRIPE_PUBLISHABLE_KEY = ['pk', 'test', 'not-a-real-key'].join('_')
  const store = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-' + name + '-')), 'store.json'))
  const contact: Contact = {
    id: 'contact_mb',
    name: 'Kevin Test',
    phone: '4045550199',
    email: opts.email ?? 'kevin@example.com',
    tags: opts.misterBrush ? ['mister brush', 'do-not-disturb'] : [],
    dnd: opts.dnd ?? opts.misterBrush,
    dndSettings: opts.misterBrush ? { SMS: { status: 'active', message: 'Mister Brush — do not contact' }, Email: { status: 'active', message: 'Mister Brush — do not contact' } } : undefined,
  }
  const calls: Call[] = []
  const sent: { type?: string; message?: string; html?: string; dndAtSend: boolean }[] = []
  const notes: string[] = []
  const original = globalThis.fetch
  let payToken = ''
  let amountCents = 0
  const calendar = opts.misterBrush ? MB_CALENDAR : DIRECT_CALENDAR
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input)
    const method = String(init?.method ?? 'GET').toUpperCase()
    const body = init?.body && typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) as Record<string, unknown> : {}
    if (url.includes('leadconnectorhq.com')) calls.push({ method, url, body })
    const statusMatch = url.match(/\/conversations\/messages\/(msg_\d+)$/)
    if (statusMatch && method === 'GET') {
      const failed = process.env.MB_TEST_DELIVERY_FAILS === '1'
      // Delivery is decided shortly after the send, like HighLevel.
      return new Response(JSON.stringify({ message: { id: statusMatch[1], status: failed && contact.dnd ? 'failed' : 'delivered', meta: failed && contact.dnd ? { error: 'Cannot send message as DND is active' } : undefined } }), { status: 200 })
    }
    if (url.includes('/conversations/messages')) {
      sent.push({ ...(body as { type?: string }), dndAtSend: contact.dnd })
      return new Response(JSON.stringify({ messageId: 'msg_' + sent.length, status: 'pending' }), { status: 201 })
    }
    if (url === 'https://api.stripe.com/v1/customers' && method === 'POST') return new Response(JSON.stringify({ id: 'cus_mb', livemode: false }), { status: 200 })
    if (url === 'https://api.stripe.com/v1/checkout/sessions' && method === 'POST') {
      payToken = new URLSearchParams(String(init?.body ?? '')).get('metadata[payToken]') ?? ''
      const boot = await store.bootstrap()
      const job = boot.jobs.find((entry) => entry.id.startsWith('job_hl_'))
      amountCents = Math.round((job?.lines.reduce((sum, line) => sum + line.price * (line.quantity || 1), 0) ?? 0) * 100)
      return new Response(JSON.stringify({ id: 'cs_test_mb', url: 'https://checkout.stripe.com/c/pay/cs_test_mb', livemode: false }), { status: 200 })
    }
    if (url.startsWith('https://api.stripe.com/v1/checkout/sessions/cs_test_mb')) {
      return new Response(JSON.stringify({
        livemode: false,
        payment_status: 'paid',
        amount_total: amountCents,
        metadata: { payToken },
        payment_intent: { id: 'pi_test_mb', status: 'succeeded', payment_method: { type: 'card', card: { brand: 'visa', last4: '4242', funding: 'debit', wallet: null } } },
      }), { status: 200 })
    }
    if (url.includes('/calendars/events')) {
      const calendarId = new URL(url).searchParams.get('calendarId')
      if (calendarId === calendar) {
        const start = new Date(Date.now() + 60 * 60 * 1000).toISOString()
        return new Response(JSON.stringify({ events: [{ id: 'appt_mb', calendarId, contactId: contact.id, startTime: start, endTime: start, title: 'TEST MB' }] }), { status: 200 })
      }
      return new Response(JSON.stringify({ events: [] }), { status: 200 })
    }
    if (url.includes('/contacts/contact_mb/notes')) {
      if (method === 'POST') notes.push(String(body.body ?? ''))
      return new Response(JSON.stringify({ notes: [] }), { status: 200 })
    }
    if (url.includes('/contacts/contact_mb/tags')) {
      const tags = (body.tags as string[] | undefined) ?? []
      if (method === 'POST') for (const tag of tags) if (!contact.tags.includes(tag)) contact.tags.push(tag)
      if (method === 'DELETE') contact.tags = contact.tags.filter((tag) => !tags.includes(tag))
      return new Response(JSON.stringify({ tags: contact.tags }), { status: 200 })
    }
    if (url.includes('/contacts/contact_mb')) {
      if (method === 'PUT') {
        if (typeof body.dnd === 'boolean') contact.dnd = body.dnd
        // Like HighLevel: clearing only the main flag leaves each channel's DND active.
        if (body.dndSettings && contact.dndSettings) contact.dndSettings = body.dndSettings as Contact['dndSettings']
        if (body.dndSettings) contact.dndSettings = body.dndSettings as Contact['dndSettings']
        if (Array.isArray(body.tags)) contact.tags = body.tags as string[]
        return new Response(JSON.stringify({ contact }), { status: 200 })
      }
      return new Response(JSON.stringify({ contact, notes: [] }), { status: 200 })
    }
    if (url.includes('/medias/')) return new Response(JSON.stringify({ files: [], id: 'folder_1', url: 'https://files.example.test/invoice.pdf', fileId: 'file_1' }), { status: 200 })
    return new Response('{}', { status: 404 })
  }) as typeof fetch
  await store.importHighLevel(globalThis.fetch)
  const boot = await store.bootstrap()
  const job = boot.jobs.find((entry) => entry.id.startsWith('job_hl_'))
  assert.ok(job)
  assert.equal(job!.source, opts.misterBrush ? 'mister_brush' : 'direct')
  const restore = () => {
    globalThis.fetch = original
    for (const [key, value] of Object.entries(previous)) {
      if (value == null) delete process.env[key]
      else process.env[key] = value
    }
  }
  const pay = async () => {
    await store.signJob(job!.id, { signatureName: 'Kevin Test', signatureDataUrl: signPng })
    const link = await store.ensureLink(job!.id)
    const token = (link as { token?: string; link?: { token: string } }).token ?? (link as { link?: { token: string } }).link?.token
    assert.ok(token)
    await store.startCheckout(token!, { tip: 0 }, 'http://127.0.0.1:9')
    const done = await store.completeCheckout(token!, 'cs_test_mb')
    assert.equal(done.paid, true)
    await store.flushBackground()
    return token!
  }
  return { store, job: job!, contact, calls, sent, notes, restore, pay }
}

const receipts = (sent: { type?: string; message?: string; html?: string; dndAtSend?: boolean }[]) => sent.filter((row) => /we received your card payment/.test((row.message ?? '') + ' ' + (row.html ?? '')))
const owner = <T>(fn: () => Promise<T>) => runAs({ role: 'owner', techId: null, name: 'Owner', userId: 'owner' }, fn)

describe('Mister Brush paid invoice after Stripe', { concurrency: false }, () => {
  test('a Mister Brush Stripe payment sends the paid invoice by text and email and restores DND and tags', async () => {
    const ctx = await setup('mb-stripe', { misterBrush: true })
    try {
      await ctx.pay()
      const got = receipts(ctx.sent)
      assert.deepEqual(got.map((row) => row.type).sort(), ['Email', 'SMS'])
      assert.ok(got.every((row) => row.dndAtSend === false), 'DND is off while the invoice goes out')
      // Tags the app itself adds on signing and payment (estimate-signed, paid-card) stay; DND goes back on.
      assert.equal(ctx.contact.dnd, true)
      assert.deepEqual(ctx.contact.dndSettings, { SMS: { status: 'active', message: 'Mister Brush — do not contact' }, Email: { status: 'active', message: 'Mister Brush — do not contact' } })
      assert.ok(ctx.contact.tags.includes('mister brush') && ctx.contact.tags.includes('do-not-disturb'))
      const tagWrites = ctx.calls.filter((call) => call.url.includes('/tags') && call.method === 'DELETE')
      assert.equal(tagWrites.length, 0, 'restore does not strip tags the app added')
      assert.ok(ctx.notes.some((note) => /paid invoice/.test(note) && /restored/.test(note)))
      const boot = await ctx.store.bootstrap()
      const invoice = boot.invoices.find((row) => row.jobId === ctx.job.id)
      assert.ok(invoice)
      const payment = boot.payments.find((row) => row.id === invoice!.paymentId)
      assert.ok(payment?.mbInvoiceSentAt)
    } finally {
      ctx.restore()
    }
  })

  test('the Mister Brush paid invoice is not sent twice', async () => {
    const ctx = await setup('mb-stripe-dup', { misterBrush: true })
    try {
      const token = await ctx.pay()
      assert.equal(receipts(ctx.sent).length, 2)
      await ctx.store.completeCheckout(token, 'cs_test_mb')
      await ctx.store.flushBackground()
      const boot = await ctx.store.bootstrap()
      const invoice = boot.invoices.find((row) => row.jobId === ctx.job.id)!
      const again = await owner(() => ctx.store.resendMisterBrushPaidInvoice(invoice.id))
      assert.equal(again.status, 'skipped')
      assert.equal(receipts(ctx.sent).length, 2)
    } finally {
      ctx.restore()
    }
  })

  test('the owner can send an earlier Mister Brush Stripe invoice once', async () => {
    const ctx = await setup('mb-stripe-resend', { misterBrush: true })
    try {
      // Simulate a payment recorded before this change: invoice saved, nothing sent.
      process.env.HIGHLEVEL_SEND = '0'
      await ctx.pay()
      process.env.HIGHLEVEL_SEND = '1'
      assert.equal(receipts(ctx.sent).length, 0)
      const boot = await ctx.store.bootstrap()
      const invoice = boot.invoices.find((row) => row.jobId === ctx.job.id)!
      await assert.rejects(runAs({ role: 'technician', techId: 'tech_x', name: 'Tech', userId: 'tech' }, () => ctx.store.resendMisterBrushPaidInvoice(invoice.id)))
      const result = await owner(() => ctx.store.resendMisterBrushPaidInvoice(invoice.id))
      assert.equal(result.status, 'sent')
      assert.deepEqual(receipts(ctx.sent).map((row) => row.type).sort(), ['Email', 'SMS'])
      assert.equal(ctx.contact.dnd, true)
      const second = await owner(() => ctx.store.resendMisterBrushPaidInvoice(invoice.id))
      assert.equal(second.status, 'skipped')
      assert.equal(receipts(ctx.sent).length, 2)
    } finally {
      ctx.restore()
    }
  })

  test('Mister Brush On my way and pay link stay blocked', async () => {
    const ctx = await setup('mb-blocked', { misterBrush: true })
    try {
      await ctx.store.signJob(ctx.job.id, { signatureName: 'Kevin Test', signatureDataUrl: signPng })
      await owner(() => ctx.store.markOnMyWay(ctx.job.id)).catch(() => undefined)
      await ctx.store.flushBackground()
      await owner(() => ctx.store.sendPayLink(ctx.job.id, 'http://127.0.0.1:9')).catch(() => undefined)
      await ctx.store.flushBackground()
      assert.equal(ctx.sent.length, 0)
      assert.equal(ctx.contact.dnd, true)
      assert.equal(ctx.calls.some((call) => call.method === 'PUT' && call.url.includes('/contacts/contact_mb')), false)
    } finally {
      ctx.restore()
    }
  })

  test('cash on a Mister Brush job sends no invoice', async () => {
    const ctx = await setup('mb-cash', { misterBrush: true })
    try {
      await ctx.store.signJob(ctx.job.id, { signatureName: 'Kevin Test', signatureDataUrl: signPng })
      await owner(() => ctx.store.updateJob(ctx.job.id, { techId: ctx.job.techId || 'tech_crowder' })).catch(() => undefined)
      await owner(() => ctx.store.recordCash(ctx.job.id, {}))
      await ctx.store.flushBackground()
      assert.equal(ctx.sent.length, 0)
      assert.equal(ctx.contact.dnd, true)
    } finally {
      ctx.restore()
    }
  })

  test('a direct customer still gets the card receipt without any DND change', async () => {
    const ctx = await setup('direct-stripe', { misterBrush: false })
    try {
      await ctx.pay()
      assert.deepEqual(receipts(ctx.sent).map((row) => row.type).sort(), ['Email', 'SMS'])
      assert.equal(ctx.calls.some((call) => call.method === 'PUT'), false)
    } finally {
      ctx.restore()
    }
  })
})
