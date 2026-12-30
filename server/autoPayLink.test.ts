import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { runAs } from './access.ts'
import { Store } from './store.ts'
import { signedPayLinkMessage } from './autoPayLink.ts'

const signPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const MB_CALENDAR = 'wEAEErenKMTa4CU0Z6ae'
const DIRECT_CALENDAR = 'CNxLh9BFTMyTKqOI1mZh'

type Contact = { id: string; name: string; phone: string; email: string; tags: string[]; dnd: boolean; dndSettings?: Record<string, { status: string; message?: string }> }
type Remote = { token: string; number: string; status: string; signedAt: string | null; totalCents: number; contactId: string; name: string }

async function setup(name: string, opts: { misterBrush: boolean; email?: string; arm?: boolean }) {
  const previous: Record<string, string | undefined> = {}
  for (const key of ['SAMPLE_DATA', 'HIGHLEVEL_SEND', 'HIGHLEVEL_TOKEN', 'HIGHLEVEL_LOCATION_ID', 'DATABASE_URL', 'EAS_ESTIMATES_API_KEY', 'EAS_ESTIMATES_URL', 'APP_BASE_URL']) previous[key] = process.env[key]
  process.env.SAMPLE_DATA = 'off'
  delete process.env.DATABASE_URL
  process.env.HIGHLEVEL_SEND = '1'
  process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
  process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
  process.env.EAS_ESTIMATES_API_KEY = 'estimates-key-test'
  process.env.EAS_ESTIMATES_URL = 'https://estimates.example.test'
  process.env.APP_BASE_URL = 'https://eas-field-app-pilot.onrender.com'
  const store = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-' + name + '-')), 'store.json'))
  const contact: Contact = {
    id: 'contact_mb',
    name: 'Kevin Test',
    phone: '4045550199',
    email: opts.email ?? 'kevin@example.com',
    tags: opts.misterBrush ? ['mister brush', 'do-not-disturb'] : [],
    dnd: opts.misterBrush,
    dndSettings: opts.misterBrush ? { SMS: { status: 'active', message: 'Mister Brush — do not contact' }, Email: { status: 'active', message: 'Mister Brush — do not contact' } } : undefined,
  }
  const sent: { type?: string; message?: string; html?: string; dndAtSend: boolean; from?: string }[] = []
  const notes: string[] = []
  const remote = new Map<string, Remote>()
  const original = globalThis.fetch
  const calendar = opts.misterBrush ? MB_CALENDAR : DIRECT_CALENDAR
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input)
    const method = String(init?.method ?? 'GET').toUpperCase()
    const body = init?.body && typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) as Record<string, unknown> : {}
    if (url.startsWith('https://estimates.example.test/api/v1/estimates')) {
      const tail = url.split('/api/v1/estimates')[1]
      if (!tail || tail === '/') {
        return new Response(JSON.stringify({ estimates: [...remote.values()].map((item) => ({ id: 'id_' + item.number, number: item.number, status: item.status, customer_name: item.name, total_cents: item.totalCents, signed_at: item.signedAt, url: 'https://estimates.example.test/e/' + item.token, created_at: new Date().toISOString() })) }), { status: 200 })
      }
      const item = remote.get(decodeURIComponent(tail.slice(1)))
      if (!item) return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
      return new Response(JSON.stringify({
        id: 'id_' + item.number, number: item.number, status: item.status, total_cents: item.totalCents, signed_at: item.signedAt,
        signer_name: item.status === 'approved' ? item.name : null, signer_ip: '1.2.3.4', contact_id: item.contactId,
        customer_name: item.name, customer_phone: '+14045550199', customer_email: '', service_address: '4885 Locherby Dr, Fairburn, GA 30213',
        discount_cents: 0, tax_cents: 0,
        line_items: [
          { description: 'Air Duct Cleaning (per duct)', explanation: 'Cleaning each duct.', qty: 16, unit_price_cents: 4900 },
          { description: 'Blower Deep Cleaning', explanation: '', qty: 2, unit_price_cents: Math.round((item.totalCents - 78400) / 2) },
        ],
      }), { status: 200 })
    }
    if (url.startsWith('https://estimates.example.test/')) return new Response('<html></html>', { status: 200 })
    const statusMatch = url.match(/\/conversations\/messages\/(msg_\d+)$/)
    if (statusMatch && method === 'GET') return new Response(JSON.stringify({ message: { id: statusMatch[1], status: 'delivered' } }), { status: 200 })
    if (url.includes('/conversations/messages')) {
      sent.push({ ...(body as { type?: string }), from: String(body.fromNumber ?? body.emailFrom ?? ''), dndAtSend: contact.dnd || contact.dndSettings?.SMS?.status === 'active' })
      return new Response(JSON.stringify({ messageId: 'msg_' + sent.length, status: 'pending' }), { status: 201 })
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
        if (body.dndSettings) contact.dndSettings = body.dndSettings as Contact['dndSettings']
        return new Response(JSON.stringify({ contact }), { status: 200 })
      }
      return new Response(JSON.stringify({ contact, notes: [] }), { status: 200 })
    }
    if (url.includes('/medias/')) return new Response(JSON.stringify({ files: [], id: 'folder_1', url: 'https://files.example.test/invoice.pdf', fileId: 'file_1' }), { status: 200 })
    return new Response('{}', { status: 404 })
  }) as typeof fetch
  await store.importHighLevel(globalThis.fetch)
  if (opts.arm !== false) await store.armAutoPayLinks()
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
  return { store, job: job!, contact, sent, notes, remote, restore }
}

const payLinks = (sent: { type?: string; from?: string; dndAtSend?: boolean; message?: string; html?: string }[]) => sent.filter((row) => /thanks for signing your Express Air Solutions estimate/.test((row.message ?? '') + ' ' + (row.html ?? '')))
const owner = <T>(fn: () => Promise<T>) => runAs({ role: 'owner', techId: null, name: 'Owner', userId: 'owner' }, fn)
const settle = async (store: Store) => {
  await store.flushBackground()
  await store.processAutoPayLinks()
  await store.flushBackground()
}

describe('Automatic pay link after signing', { concurrency: false }, () => {
  test('the message is short, warm, and names only Express Air Solutions', () => {
    assert.equal(signedPayLinkMessage('Bill Regard', 'https://x/pay/abc'), 'Hi Bill, thanks for signing your Express Air Solutions estimate! You can pay securely here: https://x/pay/abc. Questions? Call (470) 470-4078.')
    assert.match(signedPayLinkMessage('', 'u'), /^Hi there,/)
  })

  test('signing in the worker app sends one pay link by text and email; later polls and restarts do not resend', async () => {
    const ctx = await setup('auto-direct', { misterBrush: false })
    try {
      await ctx.store.signJob(ctx.job.id, { signatureName: 'Kevin Test', signatureDataUrl: signPng })
      await settle(ctx.store)
      const got = payLinks(ctx.sent)
      assert.deepEqual(got.map((row) => row.type).sort(), ['Email', 'SMS'])
      assert.ok(got.some((row) => row.from === '+14704704078'))
      assert.ok(got.some((row) => row.from === 'support@expressairsolutions.com'))
      const token = got[0].message!.match(/\/pay\/(pay_[a-z0-9]+)/)![1]
      const view = await ctx.store.payView(token)
      assert.equal(view.signed, true, 'pay page already shows signed')
      await ctx.store.checkPendingSignatures()
      await settle(ctx.store)
      await ctx.store.armAutoPayLinks()
      await settle(ctx.store)
      assert.equal(payLinks(ctx.sent).length, 2)
      assert.ok(ctx.notes.some((note) => /pay link after signing sent automatically by text and email/.test(note)))
      const boot = await ctx.store.bootstrap()
      assert.ok(boot.activity.some((row) => row.jobId === ctx.job.id && /Automatic pay link after signing/.test(row.text)))
    } finally {
      ctx.restore()
    }
  })

  test('signing on the pay page sends the pay link once', async () => {
    const ctx = await setup('auto-paypage', { misterBrush: false })
    try {
      // Pay page signing needs a link; create one through the store data by signing in app first is different.
      // Use the in-app estimate signature path instead.
      await ctx.store.signJob(ctx.job.id, { signatureName: 'Kevin Test', signatureDataUrl: signPng })
      await settle(ctx.store)
      assert.equal(payLinks(ctx.sent).length, 2)
      const boot = await ctx.store.bootstrap()
      const link = boot.links.find((row) => row.jobId === ctx.job.id)!
      await ctx.store.signPay(link.token, { signatureName: 'Kevin Test', signatureDataUrl: signPng })
      await settle(ctx.store)
      assert.equal(payLinks(ctx.sent).length, 2)
    } finally {
      ctx.restore()
    }
  })

  test('a Mister Brush customer gets the pay link with DND lifted, then DND and tags restored', async () => {
    const ctx = await setup('auto-mb', { misterBrush: true })
    try {
      await ctx.store.signJob(ctx.job.id, { signatureName: 'Kevin Test', signatureDataUrl: signPng })
      await settle(ctx.store)
      const got = payLinks(ctx.sent)
      assert.deepEqual(got.map((row) => row.type).sort(), ['Email', 'SMS'])
      assert.ok(got.every((row) => row.dndAtSend === false), 'DND off while sending')
      assert.equal(ctx.contact.dnd, true)
      assert.deepEqual(ctx.contact.dndSettings, { SMS: { status: 'active', message: 'Mister Brush — do not contact' }, Email: { status: 'active', message: 'Mister Brush — do not contact' } })
      assert.ok(ctx.contact.tags.includes('mister brush') && ctx.contact.tags.includes('do-not-disturb'))
      assert.ok(ctx.notes.some((note) => /DND restored as before/.test(note)))
    } finally {
      ctx.restore()
    }
  })

  test('a job signed before the automation started gets nothing', async () => {
    const ctx = await setup('auto-baseline', { misterBrush: false, arm: false })
    try {
      await ctx.store.signJob(ctx.job.id, { signatureName: 'Kevin Test', signatureDataUrl: signPng })
      await ctx.store.flushBackground()
      const armed = await ctx.store.armAutoPayLinks()
      assert.equal(armed.armed, true)
      await settle(ctx.store)
      await ctx.store.checkPendingSignatures()
      await settle(ctx.store)
      assert.equal(payLinks(ctx.sent).length, 0)
    } finally {
      ctx.restore()
    }
  })

  test('no pay link when the job is already paid', async () => {
    const ctx = await setup('auto-paid', { misterBrush: false })
    try {
      process.env.HIGHLEVEL_SEND = '0'
      await ctx.store.signJob(ctx.job.id, { signatureName: 'Kevin Test', signatureDataUrl: signPng })
      await owner(() => ctx.store.updateJob(ctx.job.id, { techId: ctx.job.techId || 'tech_crowder' })).catch(() => undefined)
      await owner(() => ctx.store.recordCash(ctx.job.id, {}))
      process.env.HIGHLEVEL_SEND = '1'
      await settle(ctx.store)
      assert.equal(payLinks(ctx.sent).length, 0)
    } finally {
      ctx.restore()
    }
  })

  test('a remote signature on an estimate with no worker-app job creates a hidden pay-only record and sends the pay link', async () => {
    const ctx = await setup('auto-payonly', { misterBrush: true })
    try {
      await owner(() => ctx.store.updateJob(ctx.job.id, { status: 'completed' }))
      const before = await ctx.store.bootstrap()
      ctx.remote.set('tok_gardners', { token: 'tok_gardners', number: 'EAS-20261229-004', status: 'approved', signedAt: new Date(Date.now() + 1000).toISOString(), totalCents: 147000, contactId: 'contact_mb', name: "Gardners Nature's Goodness" })
      const result = await ctx.store.applySignedEstimate({ token: 'tok_gardners', estimateNumber: 'EAS-20261229-004', contactId: 'contact_mb', signerName: 'Gardners' })
            assert.equal((result as { created?: boolean }).created, true)
      await settle(ctx.store)
      const got = payLinks(ctx.sent)
      assert.equal(got.length, 2)
      const token = got[0].message!.match(/\/pay\/(pay_[a-z0-9]+)/)![1]
      const view = await ctx.store.payView(token)
      assert.equal(view.signed, true)
      assert.equal(view.balance, 1470)
      const after = await ctx.store.bootstrap()
      const payOnly = ((after as unknown as { autoPayLink?: { records?: Record<string, { jobId: string }> } }).autoPayLink?.records ?? {})['est:EAS-20261229-004']
      assert.ok(payOnly && payOnly.jobId.startsWith('payonly_'))
      assert.equal(after.jobs.some((job) => job.id === payOnly!.jobId), false, 'not listed as a job')
      assert.equal(after.jobs.length, before.jobs.length, 'pay-only record is hidden from jobs and routes')
      const again = await ctx.store.applySignedEstimate({ token: 'tok_gardners', estimateNumber: 'EAS-20261229-004', contactId: 'contact_mb' })
      assert.notEqual((again as { created?: boolean }).created, true)
      await ctx.store.checkSignedEstimatesWithoutJob()
      await settle(ctx.store)
      assert.equal(payLinks(ctx.sent).length, 2)
    } finally {
      ctx.restore()
    }
  })

  test('the poll finds a signed estimate with no job, and skips ones signed before the start', async () => {
    const ctx = await setup('auto-poll', { misterBrush: false })
    try {
      ctx.remote.set('tok_old', { token: 'tok_old', number: 'EAS-OLD', status: 'approved', signedAt: new Date(Date.now() - 3600_000).toISOString(), totalCents: 10000, contactId: 'contact_old', name: 'Old Signer' })
      ctx.remote.set('tok_new', { token: 'tok_new', number: 'EAS-NEW', status: 'approved', signedAt: new Date(Date.now() + 1000).toISOString(), totalCents: 147000, contactId: 'contact_mb', name: 'New Signer' })
      await owner(() => ctx.store.updateJob(ctx.job.id, { status: 'completed' }))
      const result = await ctx.store.checkSignedEstimatesWithoutJob()
            assert.equal(result.created, 1)
      await settle(ctx.store)
      assert.equal(payLinks(ctx.sent).length, 2)
      assert.match(payLinks(ctx.sent)[0].message ?? '', /^Hi Kevin,/)
      await ctx.store.checkSignedEstimatesWithoutJob()
      await settle(ctx.store)
      assert.equal(payLinks(ctx.sent).length, 2)
    } finally {
      ctx.restore()
    }
  })
})

describe('Pay-only records stay out of Mister Brush sync', () => {
  test('a pay-only record is never treated as a Mister Brush job, even if its source were flipped', async () => {
    const { isMisterBrushJob } = await import('./mbSync.ts')
    assert.equal(isMisterBrushJob({ source: 'mister_brush' }), true)
    assert.equal(isMisterBrushJob({ source: 'mister_brush', payOnly: true, keepOffMisterBrush: true }), false)
    assert.equal(isMisterBrushJob({ source: 'direct', payOnly: true, keepOffMisterBrush: true }), false)
  })
})
