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


describe('change order signing link channels', { concurrency: false }, () => {
  async function signedChange(store: Store, jobId: string) {
    await store.signJob(jobId, { signatureName: 'Both Channels', signatureDataUrl: signPng })
    const job = (await store.bootstrap()).jobs.find((entry) => entry.id === jobId)!
    await store.saveJobItems(jobId, [
      ...job.lines.map((line) => ({ id: line.id, catalogId: line.catalogId ?? null, name: line.name, description: line.description ?? '', quantity: line.quantity || 1, price: line.price })),
      { id: 'line_custom', catalogId: null, name: 'Vent seal', description: 'Custom seal', quantity: 1, price: 25 },
    ])
    const order = ((await store.bootstrap()).changeOrders ?? []).find((entry) => entry.jobId === jobId && entry.status === 'pending')
    assert.ok(order)
    return order!
  }

  const cases: { name: string; phone: string; email: string; expected: string[] }[] = [
    { name: 'both text and email when the customer has both', phone: '4045550111', email: 'both@example.com', expected: ['SMS', 'Email'] },
    { name: 'email only when there is no phone', phone: '', email: 'only@example.com', expected: ['Email'] },
    { name: 'text only when there is no email', phone: '4045550111', email: '', expected: ['SMS'] },
    { name: 'nothing when there is no phone or email', phone: '', email: '', expected: [] },
    { name: 'never the personal address', phone: '', email: 'enterprisescrowder@gmail.com', expected: [] },
  ]
  for (const c of cases) {
    test('a change order signing link goes by ' + c.name, async () => {
      const { store, job, sent, restore } = await setup('co', { phone: c.phone, email: c.email })
      try {
        const order = await signedChange(store, job.id)
        sent.length = 0
        const result = await store.sendChangeOrderLink(job.id, order.id, 'http://127.0.0.1:9')
        assert.deepEqual(sent.map((row) => row.type), c.expected)
        assert.equal(result.texted, c.expected.includes('SMS'))
        assert.equal(result.emailed, c.expected.includes('Email'))
        for (const row of sent) {
          assert.ok(bodyOf(row).includes(result.url))
          if (row.type === 'SMS') {
            assert.equal(row.toNumber, c.phone)
          }
          if (row.type === 'Email') assert.equal(row.emailTo, c.email)
        }
        if (c.expected.length === 2) assert.match(result.changeOrder.history.at(-1)?.detail ?? '', /texted and emailed/)
      } finally {
        restore()
      }
    })
  }

  test('a Mister Brush customer gets no change order signing link by text or email', async () => {
    const { store, job, sent, restore } = await setup('co-mb', { phone: '4045550111', email: 'both@example.com', tags: ['mister brush'] })
    try {
      const order = await signedChange(store, job.id)
      sent.length = 0
      await assert.rejects(() => store.sendChangeOrderLink(job.id, order.id, 'http://127.0.0.1:9'), /do-not-disturb/)
      assert.equal(sent.length, 0)
    } finally {
      restore()
    }
  })

  test('a change order signing link sends nothing when sending is off or the customer is not linked to the CRM', async () => {
    const { store, job, sent, restore } = await setup('co-guard', { phone: '4045550111', email: 'both@example.com' })
    try {
      const order = await signedChange(store, job.id)
      sent.length = 0
      process.env.HIGHLEVEL_SEND = '0'
      const off = await store.sendChangeOrderLink(job.id, order.id, 'http://127.0.0.1:9')
      assert.equal(off.texted, false)
      assert.equal(off.emailed, false)
      process.env.HIGHLEVEL_SEND = '1'
      const internal = store as unknown as { update: (fn: (data: { crmLinks: { kind: string; localId: string }[] }) => void) => Promise<void> }
      await internal.update((data) => {
        data.crmLinks = data.crmLinks.filter((link) => !(link.kind === 'contact' && link.localId === job.customerId))
      })
      const unlinked = await store.sendChangeOrderLink(job.id, order.id, 'http://127.0.0.1:9')
      assert.equal(unlinked.texted, false)
      assert.equal(unlinked.emailed, false)
      assert.match(unlinked.detail, /not linked to the CRM/)
      assert.equal(sent.length, 0)
    } finally {
      restore()
    }
  })

  test('a failed change order text still sends the email', async () => {
    const { store, job, sent, restore } = await setup('co-fail', { phone: '4045550111', email: 'both@example.com' })
    try {
      const order = await signedChange(store, job.id)
      sent.length = 0
      const mocked = globalThis.fetch
      globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        if (String(input).includes('/conversations/messages') && JSON.parse(String(init?.body ?? '{}')).type === 'SMS') {
          sent.push(JSON.parse(String(init?.body ?? '{}')) as Sent)
          return new Response('{}', { status: 500 })
        }
        return mocked(input, init)
      }) as typeof fetch
      const result = await store.sendChangeOrderLink(job.id, order.id, 'http://127.0.0.1:9')
      assert.equal(result.texted, false)
      assert.equal(result.emailed, true)
      assert.deepEqual(sent.map((row) => row.type), ['SMS', 'Email'])
    } finally {
      restore()
    }
  })
})
