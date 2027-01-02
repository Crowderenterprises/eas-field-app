import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { isIgnoredZelleSender, jobNumbersInMemo, parseZelleAmount, zelleNameMatches } from '../shared/zelleAlert.ts'
import type { Customer, Job, StoreData } from '../shared/types.ts'
import { createApp } from './app.ts'
import { createSeed } from './seed.ts'

const SECRET = 'test-zelle-secret-' + 'x'.repeat(32)
const signPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

type Flusher = { flushBackground(): Promise<void> }

function listen(file: string) {
  const { app, store } = createApp(file) as unknown as { app: ReturnType<typeof createApp>['app']; store: Flusher }
  const server = app.listen(0, '127.0.0.1')
  return new Promise<{ port: number; store: Flusher; close: () => Promise<void> }>((resolve) => {
    server.once('listening', () => {
      const port = (server.address() as AddressInfo).port
      resolve({ port, store, close: () => new Promise((done, reject) => server.close((err) => (err ? reject(err) : done()))) })
    })
  })
}

async function j(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  const text = await res.text()
  const body = text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : { raw: text }
  return { status: res.status, body }
}

function customer(id: string, name: string): Customer {
  const seed = createSeed('2026-12-16').customers[0]
  return { ...(seed ?? ({} as Customer)), id, name, phone: '4045550100', email: `${id}@example.com` }
}

function job(id: string, customerId: string, jobNumber: number, price: number): Job {
  return {
    id,
    customerId,
    techId: 'tech_devin',
    date: '2026-12-16',
    start: '09:00',
    end: '11:00',
    status: 'completed',
    source: 'direct',
    lines: [{ id: `${id}_line`, catalogId: null, name: 'Service', description: '', quantity: 1, unit: 'job', price, standardPrice: price, changedFromStandard: false, checklist: [], partsMaterials: false }],
    customerNotes: '',
    officeNotes: '',
    createdAt: '2026-12-16T12:00:00.000Z',
    paySignName: 'Signed',
    paySignDataUrl: signPng,
    paySignedAt: '2026-12-16T12:00:00.000Z',
    paySignIp: '',
    signedTotal: price,
    originalLines: [],
    recordedByName: 'Sample office',
    recordedByUserId: null,
    updatedAt: '2026-12-16T12:00:00.000Z',
    onMyWaySentAt: null,
    onMyWayTexted: false,
    arrivedAt: '2026-12-16T13:00:00.000Z',
    estimateSignToken: '',
    estimateSignUrl: '',
    estimateRemoteId: '',
    estimateRemoteNumber: '',
    estimateRemoteStatus: '',
    jobNumber,
  } as unknown as Job
}

type Setup = { customers: Customer[]; jobs: Job[] }

async function withApp(setup: Setup, run: (ctx: { base: string; file: string; store: Flusher }) => Promise<void>) {
  const previous = { secret: process.env.ZELLE_ALERT_SECRET, db: process.env.DATABASE_URL, send: process.env.HIGHLEVEL_SEND }
  process.env.ZELLE_ALERT_SECRET = SECRET
  delete process.env.DATABASE_URL
  process.env.HIGHLEVEL_SEND = '0'
  const dir = mkdtempSync(path.join(tmpdir(), 'eas-zelle-alert-'))
  const file = path.join(dir, 'store.json')
  const data: StoreData = createSeed('2026-12-16')
  data.customers = setup.customers
  data.jobs = setup.jobs
  data.payments = []
  data.invoices = []
  data.activity = []
  writeFileSync(file, JSON.stringify(data))
  const { port, store, close } = await listen(file)
  try {
    await run({ base: `http://127.0.0.1:${port}`, file, store })
  } finally {
    await store.flushBackground().catch(() => undefined)
    await close()
    if (previous.secret == null) delete process.env.ZELLE_ALERT_SECRET
    else process.env.ZELLE_ALERT_SECRET = previous.secret
    if (previous.db != null) process.env.DATABASE_URL = previous.db
    if (previous.send == null) delete process.env.HIGHLEVEL_SEND
    else process.env.HIGHLEVEL_SEND = previous.send
  }
}

function alert(base: string, body: Record<string, unknown>, secret: string | null = SECRET) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (secret != null) headers['x-zelle-alert-secret'] = secret
  return j(`${base}/api/integrations/zelle-alert`, { method: 'POST', headers, body: JSON.stringify(body) })
}

const office = { 'content-type': 'application/json', 'x-demo-role': 'owner' }
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as StoreData

describe('Chase Zelle alert matching helpers', () => {
  test('names, memos, amounts and the ignore list', () => {
    assert.equal(zelleNameMatches('ERIC PEREZ', 'Eric Perez'), true)
    assert.equal(zelleNameMatches('ERIC J PEREZ', 'Eric Perez'), true)
    assert.equal(zelleNameMatches('ERIC PERES', 'Eric Perez'), false)
    assert.equal(zelleNameMatches('PEREZ ERIC', 'Eric Perez'), true)
    assert.equal(zelleNameMatches('Perez, Eric', 'Eric J. Perez'), true)
    assert.equal(zelleNameMatches('ERIC PEREZ JR', 'Eric Perez'), true)
    assert.equal(zelleNameMatches('LAURA PEREZ', 'Eric Perez'), false)
    assert.equal(zelleNameMatches('MARIA LOPEZ', 'Eric Perez'), false)
    assert.equal(zelleNameMatches('ERIC', 'Eric Perez'), false)
    assert.deepEqual(jobNumbersInMemo('Memo EAS-1038 thanks'), [1038])
    assert.deepEqual(jobNumbersInMemo('eas 1042'), [1042])
    assert.deepEqual(jobNumbersInMemo('N/A'), [])
    assert.equal(parseZelleAmount('$1,150.00'), 1150)
    assert.equal(parseZelleAmount('abc'), null)
    const list = ['YE ALLPOINT SERVICES', 'BEN CROWDER']
    assert.equal(isIgnoredZelleSender('YE ALLPOINT SERVICES LLC', list), true)
    assert.equal(isIgnoredZelleSender('Ben Crowder', list), true)
    assert.equal(isIgnoredZelleSender('Eric Perez', list), false)
  })
})

describe('Chase Zelle alert endpoint', { concurrency: false }, () => {
  test('a bad or missing secret returns 401 and changes nothing', async () => {
    await withApp({ customers: [customer('c1', 'Eric Perez')], jobs: [job('j1', 'c1', 1038, 150)] }, async ({ base, file }) => {
      const body = { senderName: 'ERIC PEREZ', amount: '$150.00', sentDate: 'Dec 14, 2026', transactionNumber: '32015278049', memo: 'N/A', gmailMessageId: 'g1' }
      assert.equal((await alert(base, body, 'wrong-secret')).status, 401)
      assert.equal((await alert(base, body, null)).status, 401)
      const data = read(file)
      assert.equal(data.payments.length, 0)
      assert.equal((data.zelleAlerts ?? []).length, 0)
    })
  })

  test('a job number in the memo with the same open balance is confirmed', async () => {
    await withApp({ customers: [customer('c1', 'Different Name'), customer('c2', 'Other Person')], jobs: [job('j1', 'c1', 1038, 150), job('j2', 'c2', 1039, 90)] }, async ({ base, file, store }) => {
      const res = await alert(base, { senderName: 'DIFFERENT NAME', amount: 150, sentDate: 'Dec 14, 2026', transactionNumber: '111', memo: 'EAS-1038', gmailMessageId: 'g1' })
      assert.equal(res.status, 200)
      assert.equal(res.body.outcome, 'confirmed')
      assert.equal(res.body.jobId, 'j1')
      await store.flushBackground()
      const data = read(file)
      const pay = data.payments.find((p) => p.jobId === 'j1')!
      assert.equal(pay.method, 'zelle')
      assert.equal(pay.status, 'succeeded')
      assert.equal(pay.autoConfirmed, true)
      assert.equal(pay.zelleTransactionNumber, '111')
      assert.equal(data.payments.some((p) => p.jobId === 'j2'), false)
      assert.equal(data.activity.some((a) => a.jobId === 'j1' && a.text === 'Zelle $150.00 from DIFFERENT NAME auto-confirmed from Chase alert #111'), true)
      assert.equal((data.invoices ?? []).some((inv) => inv.paymentId === pay.id), true)
    })
  })

  test('the sender name plus the exact amount on one open job is confirmed', async () => {
    await withApp({ customers: [customer('c1', 'Eric Perez'), customer('c2', 'Maria Lopez')], jobs: [job('j1', 'c1', 1040, 150), job('j2', 'c2', 1041, 150)] }, async ({ base, file }) => {
      const res = await alert(base, { senderName: 'ERIC PEREZ', amount: '$150.00', sentDate: 'Dec 14, 2026', transactionNumber: '222', memo: 'N/A', gmailMessageId: 'g2' })
      assert.equal(res.body.outcome, 'confirmed')
      assert.equal(res.body.jobId, 'j1')
      const data = read(file)
      assert.equal(data.payments.filter((p) => p.status === 'succeeded').length, 1)
      assert.equal((data.unmatchedZelle ?? []).length, 0)
    })
  })

  test('two open jobs with the same name and amount go to Unmatched Zelle', async () => {
    await withApp({ customers: [customer('c1', 'Eric Perez')], jobs: [job('j1', 'c1', 1040, 150), job('j2', 'c1', 1041, 150)] }, async ({ base, file }) => {
      const res = await alert(base, { senderName: 'ERIC PEREZ', amount: 150, sentDate: 'Dec 14, 2026', transactionNumber: '333', memo: 'N/A', gmailMessageId: 'g3' })
      assert.equal(res.body.outcome, 'unmatched')
      const data = read(file)
      assert.equal(data.payments.length, 0)
      assert.equal(data.unmatchedZelle?.length, 1)
      assert.equal(data.unmatchedZelle?.[0]?.transactionNumber, '333')
      assert.equal(data.unmatchedZelle?.[0]?.senderName, 'ERIC PEREZ')
    })
  })

  test('a wrong amount goes to Unmatched Zelle, and the office can apply it to a job', async () => {
    await withApp({ customers: [customer('c1', 'Eric Perez')], jobs: [job('j1', 'c1', 1040, 150)] }, async ({ base, file }) => {
      const res = await alert(base, { senderName: 'ERIC PEREZ', amount: 120, sentDate: 'Dec 14, 2026', transactionNumber: '444', memo: 'N/A', gmailMessageId: 'g4' })
      assert.equal(res.body.outcome, 'unmatched')
      let data = read(file)
      assert.equal(data.payments.length, 0)
      const row = data.unmatchedZelle![0]!
      assert.match(row.reason, /amount does not match/)
      const listed = await j(`${base}/api/unmatched-zelle`, { headers: office })
      assert.equal((listed.body as unknown[]).length, 1)
      const applied = await j(`${base}/api/unmatched-zelle/${row.id}/apply`, { method: 'POST', headers: office, body: JSON.stringify({ jobId: 'j1' }) })
      assert.equal(applied.status, 200)
      data = read(file)
      const pay = data.payments.find((p) => p.jobId === 'j1')!
      assert.equal(pay.method, 'zelle')
      assert.equal(pay.amount, 120)
      assert.equal(pay.zelleTransactionNumber, '444')
      assert.equal((data.unmatchedZelle ?? []).length, 0)
    })
  })

  test('an ignored sender is recorded only and never flagged', async () => {
    await withApp({ customers: [customer('c1', 'Eric Perez')], jobs: [job('j1', 'c1', 1040, 150)] }, async ({ base, file }) => {
      const senders = ['YE ALLPOINT SERVICES LLC', 'TAD CLEANING', 'BEN ZOHAR CROWDER', 'BEN CROWDER', 'QUENTAVAISE CROWDER', 'CROWDER AIR SOLUTIONS LLC']
      for (const [i, sender] of senders.entries()) {
        const res = await alert(base, { senderName: sender, amount: 150, sentDate: 'Dec 14, 2026', transactionNumber: `ignore-${i}`, memo: 'EAS-1040', gmailMessageId: `gi${i}` })
        assert.equal(res.body.outcome, 'ignored', sender)
      }
      const data = read(file)
      assert.equal(data.payments.length, 0)
      assert.equal((data.unmatchedZelle ?? []).length, 0)
      assert.equal(data.zelleAlerts?.filter((r) => r.outcome === 'ignored').length, 6)
    })
  })

  test('the same transaction number is never applied twice', async () => {
    await withApp({ customers: [customer('c1', 'Eric Perez')], jobs: [job('j1', 'c1', 1040, 300)] }, async ({ base, file }) => {
      const body = { senderName: 'ERIC PEREZ', amount: 150, sentDate: 'Dec 14, 2026', transactionNumber: '555', memo: 'N/A', gmailMessageId: 'g5' }
      const first = await alert(base, body)
      assert.equal(first.body.outcome, 'unmatched')
      const second = await alert(base, body)
      assert.equal(second.body.outcome, 'duplicate')
      const data = read(file)
      assert.equal(data.unmatchedZelle?.length, 1)
      assert.equal(data.zelleAlerts?.length, 1)
    })
  })

  test('a confirmed transaction sent again does not add a second payment', async () => {
    await withApp({ customers: [customer('c1', 'Eric Perez')], jobs: [job('j1', 'c1', 1040, 150)] }, async ({ base, file }) => {
      const body = { senderName: 'ERIC PEREZ', amount: 150, sentDate: 'Dec 14, 2026', transactionNumber: '666', memo: 'N/A', gmailMessageId: 'g6' }
      assert.equal((await alert(base, body)).body.outcome, 'confirmed')
      assert.equal((await alert(base, { ...body, gmailMessageId: 'g6b' })).body.outcome, 'duplicate')
      const data = read(file)
      assert.equal(data.payments.length, 1)
    })
  })

  test('the office can dismiss an Unmatched Zelle item without marking anything paid', async () => {
    await withApp({ customers: [], jobs: [] }, async ({ base, file }) => {
      const res = await alert(base, { senderName: 'TEST ZELLE ALERT CHECK', amount: 0.37, sentDate: 'Dec 28, 2026', transactionNumber: 'TEST-1', memo: 'N/A', gmailMessageId: 'test' })
      assert.equal(res.body.outcome, 'unmatched')
      const id = res.body.unmatchedId as string
      const dismissed = await j(`${base}/api/unmatched-zelle/${id}/dismiss`, { method: 'POST', headers: office, body: '{}' })
      assert.equal(dismissed.status, 200)
      const data = read(file)
      assert.equal((data.unmatchedZelle ?? []).length, 0)
      assert.equal(data.payments.length, 0)
    })
  })
  test('a memo job number whose sender is not that job customer goes to Unmatched Zelle', async () => {
    await withApp({ customers: [customer('c1', 'Eric Perez'), customer('c2', 'Laura Gomez')], jobs: [job('j1', 'c1', 1038, 150), job('j2', 'c2', 1039, 150)] }, async ({ base, file }) => {
      const res = await alert(base, { senderName: 'LAURA GOMEZ', amount: 150, sentDate: 'Dec 14, 2026', transactionNumber: '777', memo: 'EAS-1038', gmailMessageId: 'g7' })
      assert.equal(res.body.outcome, 'unmatched')
      const data = read(file)
      assert.equal(data.payments.length, 0)
      assert.equal(data.unmatchedZelle?.length, 1)
      assert.match(data.unmatchedZelle![0]!.reason, /not the customer on EAS-1038/)
    })
  })

  test('a sender name that matches two customer records goes to Unmatched Zelle', async () => {
    await withApp({ customers: [customer('c1', 'Eric Perez'), customer('c2', 'Eric Perez')], jobs: [job('j1', 'c1', 1040, 150)] }, async ({ base, file }) => {
      const res = await alert(base, { senderName: 'ERIC PEREZ', amount: 150, sentDate: 'Dec 14, 2026', transactionNumber: '888', memo: 'N/A', gmailMessageId: 'g8' })
      assert.equal(res.body.outcome, 'unmatched')
      const data = read(file)
      assert.equal(data.payments.length, 0)
      assert.match(data.unmatchedZelle![0]!.reason, /2 customer records/)
    })
  })

  test('a job with no linked customer record goes to Unmatched Zelle', async () => {
    await withApp({ customers: [], jobs: [job('j1', 'missing', 1038, 150)] }, async ({ base, file }) => {
      const res = await alert(base, { senderName: 'ERIC PEREZ', amount: 150, sentDate: 'Dec 14, 2026', transactionNumber: '999', memo: 'EAS-1038', gmailMessageId: 'g9' })
      assert.equal(res.body.outcome, 'unmatched')
      assert.equal(read(file).payments.length, 0)
    })
  })

  test('a reversed sender name still matches the linked customer', async () => {
    await withApp({ customers: [customer('c1', 'Eric Perez')], jobs: [job('j1', 'c1', 1040, 150)] }, async ({ base }) => {
      const res = await alert(base, { senderName: 'PEREZ, ERIC', amount: 150, sentDate: 'Dec 14, 2026', transactionNumber: '1010', memo: 'N/A', gmailMessageId: 'g10' })
      assert.equal(res.body.outcome, 'confirmed')
    })
  })
})
