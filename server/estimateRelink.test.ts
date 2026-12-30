import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import type { Store } from './store.ts'
import type { Job, StoreData } from '../shared/types.ts'

type Internal = {
  update<T>(fn: (data: StoreData) => T | Promise<T>): Promise<T>
  read<T>(fn: (data: StoreData) => T | Promise<T>): Promise<T>
}

type Fixture = {
  store: Store
  internal: Internal
  jobId: string
  job: () => Promise<Job>
  created: { token: string; number: string; line_items: { description: string; unit_price_cents: number; qty: number }[] }[]
  messages: string[]
  hooks: { onCreate?: () => Promise<void>; onRead?: (token: string) => Promise<void> }
  approved: Set<string>
  polled: string[]
  blocked: { value: boolean }
}

async function fixture(run: (f: Fixture) => Promise<void>) {
  const settings: Record<string, string | undefined> = {
    SAMPLE_DATA: 'off',
    HIGHLEVEL_SEND: '1',
    HIGHLEVEL_TOKEN: 'hl-token-test',
    HIGHLEVEL_LOCATION_ID: 'location-test',
    EAS_ESTIMATES_API_KEY: 'estimate-key-test',
    EAS_ESTIMATES_URL: 'https://estimates.example.test',
    DATABASE_URL: undefined,
  }
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]))
  for (const [key, value] of Object.entries(settings)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  const dir = mkdtempSync(path.join(tmpdir(), 'eas-relink-'))
  const original = globalThis.fetch
  const { Store } = await import('./store.ts')
  const store = new Store(path.join(dir, 'store.json'), { backend: 'memory' })
  const internal = store as unknown as Internal
  const created: Fixture['created'] = []
  const messages: string[] = []
  const hooks: Fixture['hooks'] = {}
  const approved = new Set<string>()
  const polled: string[] = []
  const blocked = { value: true }
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input)
    if (url === 'https://estimates.example.test/api/v1/estimates' && init?.method === 'POST') {
      const payload = JSON.parse(String(init.body ?? '{}'))
      const n = created.length + 1
      const token = 'relink-token-' + n
      const number = 'EAS-RELINK-' + n
      created.push({ token, number, line_items: payload.line_items })
      const hook = hooks.onCreate
      hooks.onCreate = undefined
      if (hook) await hook()
      return Response.json({ id: 'remote-' + n, token, number, url: 'https://estimates.example.test/e/' + token }, { status: 201 })
    }
    const remote = /^https:\/\/estimates\.example\.test\/api\/v1\/estimates\/([^/?]+)/.exec(url)
    if (remote) {
      const token = remote[1]
      polled.push(token)
      const hook = hooks.onRead
      hooks.onRead = undefined
      if (hook) await hook(token)
      return Response.json(approved.has(token)
        ? { status: 'approved', signed_at: new Date().toISOString(), signer_name: 'Test Client', signature_png: 'data:image/png;base64,AAAA' }
        : { status: 'awaiting_approval' })
    }
    if (url.includes('/conversations/messages')) {
      messages.push(String(init?.body ?? ''))
      return Response.json({ messageId: 'msg-' + messages.length, status: 'pending' }, { status: 201 })
    }
    if (url.includes('/notes')) return Response.json({ note: { id: 'note' }, notes: [] })
    if (url.includes('/contacts/contact_test')) {
      return Response.json({ contact: {
        id: 'contact_test', name: 'Test Client', phone: '4045550199', email: 'test.client@example.com',
        tags: [], dnd: blocked.value,
      } })
    }
    return Response.json({})
  }) as typeof fetch
  try {
    await internal.update((data) => {
      data.customers.push({
        id: 'cust_relink', name: 'Test Client', phone: '4045550199', email: 'test.client@example.com',
        line1: '123 Main St', city: 'Atlanta', state: 'GA', zip: '30342', neighborhood: '', lat: 0, lng: 0, notes: '',
      })
      data.crmLinks.push({ kind: 'contact', localId: 'cust_relink', remoteId: 'contact_test', updatedAt: new Date().toISOString() })
    })
    const job = await store.createJob({
      customerId: 'cust_relink', date: new Date().toISOString().slice(0, 10), start: '09:00', end: '11:00',
      lines: [{ catalogId: null, name: 'Chimney Cleaning', description: 'Sweep the chimney.', price: 149, quantity: 1 }],
    })
    await store.saveEstimate({
      customerId: job.customerId, jobId: job.id,
      lines: job.lines.map((line) => ({ name: line.name, price: line.price })), note: '',
    })
    await run({
      store, internal, jobId: job.id, created, messages, hooks, approved, polled, blocked,
      job: () => internal.read((data) => structuredClone(data.jobs.find((entry) => entry.id === job.id)!)),
    })
  } finally {
    await store.close()
    globalThis.fetch = original
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(dir, { recursive: true, force: true })
  }
}

async function makeBlockedLink(f: Fixture) {
  f.blocked.value = true
  await assert.rejects(() => f.store.sendCustomerDocument(f.jobId, { kind: 'estimate' }), /do-not-text/i)
  const job = await f.job()
  assert.ok(job.estimateSignToken)
  return job
}

function assertCleared(job: Job) {
  assert.equal(job.estimateSignToken, '')
  assert.equal(job.estimateSignUrl, '')
  assert.equal(job.estimateRemoteId, '')
  assert.equal(job.estimateRemoteNumber, '')
  assert.equal(job.estimateRemoteStatus, '')
  assert.ok(!job.estimateSignCreatedAt)
}

const extra = { catalogId: null, name: 'Creosote Removal', description: 'Removing creosote buildup.', price: 129, quantity: 1 }

async function activities(f: Fixture) {
  return f.internal.read((data) => data.activity
    .filter((entry) => entry.jobId === f.jobId && entry.text.includes('was for the old items'))
    .map((entry) => entry.text))
}

describe('refresh signing link after estimate edits', { concurrency: false }, () => {
  test('saving unchanged items keeps the link; adding an item clears it and the next send creates a new one', async () => {
    await fixture(async (f) => {
      const first = await makeBlockedLink(f)
      await f.store.saveJobItems(f.jobId, structuredClone(first.lines))
      await f.store.updateJobLines(f.jobId, structuredClone(first.lines))
      await f.store.updateJob(f.jobId, { lines: structuredClone(first.lines), officeNotes: 'Same items' })
      const unchanged = await f.job()
      assert.equal(unchanged.estimateSignToken, first.estimateSignToken)
      assert.equal(unchanged.estimateSignCreatedAt, first.estimateSignCreatedAt)
      assert.deepEqual(await activities(f), [])

      const saved = await f.store.saveJobItems(f.jobId, [...unchanged.lines, extra])
      assertCleared(saved.job)
      assertCleared(await f.job())
      assert.deepEqual(await activities(f), [
        'Signing link EAS-RELINK-1 was for the old items; a new one will be made on the next send',
      ])

      f.polled.length = 0
      await f.store.checkPendingSignatures(globalThis.fetch)
      assert.deepEqual(f.polled, [])
      assert.equal(f.created.length, 1)

      f.blocked.value = false
      const sent = await f.store.sendCustomerDocument(f.jobId, { kind: 'estimate', resend: true })
      assert.equal(f.created.length, 2)
      assert.deepEqual(f.created[1].line_items.map((line) => [line.description, line.unit_price_cents]), [
        ['Chimney Cleaning', 14900], ['Creosote Removal', 12900],
      ])
      assert.equal(sent.signUrl, 'https://estimates.example.test/e/relink-token-2')
      assert.equal((await f.job()).estimateSignToken, 'relink-token-2')
      assert.ok(f.messages.length > 0)
      for (const message of f.messages) {
        assert.ok(message.includes('relink-token-2'))
        assert.equal(message.includes('relink-token-1'), false)
      }

      f.blocked.value = true
      await assert.rejects(() => f.store.sendCustomerDocument(f.jobId, { kind: 'estimate', resend: true }), /do-not-text/i)
      assert.equal(f.created.length, 2)
    })
  })

  test('line updates, office edits, discounts and CRM price changes clear unsigned links', async () => {
    await fixture(async (f) => {
      let job = await makeBlockedLink(f)
      const updated = await f.store.updateJobLines(f.jobId, [{ ...job.lines[0], price: 160 }])
      assertCleared(updated)

      job = await makeBlockedLink(f)
      await f.store.updateJobLines(f.jobId, [{ ...job.lines[0], partsMaterials: true }])
      assert.equal((await f.job()).estimateSignToken, job.estimateSignToken)

      const office = await f.store.updateJob(f.jobId, { lines: [...(await f.job()).lines, extra] })
      assertCleared(office)

      job = await makeBlockedLink(f)
      await f.store.updateJob(f.jobId, { catalogIds: ['cat_duct'] })
      assertCleared(await f.job())

      await makeBlockedLink(f)
      await f.internal.update((data) => {
        const live = data.jobs.find((entry) => entry.id === f.jobId)! as Job & { discount?: number }
        live.discount = 10
      })
      assertCleared(await f.job())

      await makeBlockedLink(f)
      await f.internal.update((data) => {
        const live = data.jobs.find((entry) => entry.id === f.jobId)!
        live.lines.push({ ...live.lines[0], id: 'discount-line', name: 'Discount', price: -20 })
      })
      assertCleared(await f.job())

      await makeBlockedLink(f)
      await f.internal.update((data) => {
        data.jobs.find((entry) => entry.id === f.jobId)!.lines[0].price = 99
      })
      assertCleared(await f.job())
      assert.equal((await activities(f)).length, 6)
    })
  })

  test('signed and approved jobs keep their signing links', async () => {
    for (const mode of ['local', 'approved'] as const) {
      await fixture(async (f) => {
        await makeBlockedLink(f)
        await f.internal.update((data) => {
          const job = data.jobs.find((entry) => entry.id === f.jobId)!
          if (mode === 'approved') job.estimateRemoteStatus = 'approved'
          else {
            job.paySignedAt = new Date().toISOString()
            job.paySignName = 'Test Client'
          }
        })
        const before = await f.job()
        const change = await f.store.saveJobItems(f.jobId, [...before.lines, extra])
        assert.equal(change.mode, 'change_order')
        await assert.rejects(() => f.store.updateJobLines(f.jobId, before.lines), /After signing/)
        await assert.rejects(() => f.store.updateJob(f.jobId, { lines: before.lines }), /After signing/)
        await f.store.updateJob(f.jobId, { officeNotes: 'Signed job' })
        await f.internal.update((data) => {
          data.jobs.find((entry) => entry.id === f.jobId)!.lines[0].price = 99
        })
        const after = await f.job()
        for (const key of ['estimateSignToken', 'estimateSignUrl', 'estimateRemoteId', 'estimateRemoteNumber', 'estimateRemoteStatus', 'estimateSignCreatedAt'] as const) {
          assert.equal(after[key], before[key], mode + ': ' + key)
        }
        assert.deepEqual(await activities(f), [])
      })
    }
  })

  test('signature checks and webhooks ignore a link cleared while they were running', async () => {
    await fixture(async (f) => {
      for (const mode of ['poll', 'refresh'] as const) {
        const first = await makeBlockedLink(f)
        f.approved.add(first.estimateSignToken)
        f.hooks.onRead = async () => {
          const job = await f.job()
          await f.store.saveJobItems(f.jobId, [...job.lines, extra])
          await makeBlockedLink(f)
        }
        if (mode === 'poll') {
          const result = await f.store.checkPendingSignatures(globalThis.fetch)
          assert.equal(result.signed, 0)
        } else {
          const result = await f.store.refreshEstimateSignature(f.jobId, globalThis.fetch)
          assert.equal(result.signed, false)
        }
        const job = await f.job()
        assert.notEqual(job.estimateSignToken, first.estimateSignToken)
        assert.notEqual(job.estimateRemoteStatus, 'approved')
        assert.equal(job.paySignedAt, null)

        const webhook = await f.store.applySignedEstimate({
          token: first.estimateSignToken, estimateNumber: first.estimateRemoteNumber,
          contactId: 'contact_test', signerName: 'Test Client',
        })
        assert.equal(webhook.signed, false)
        assert.notEqual((await f.job()).estimateRemoteStatus, 'approved')
      }
      const current = await f.job()
      f.approved.add(current.estimateSignToken)
      const result = await f.store.checkPendingSignatures(globalThis.fetch)
      assert.equal(result.signed, 1)
      assert.equal((await f.job()).estimateRemoteStatus, 'approved')
    })
  })

  test('a send that overlaps an edit does not restore the outdated link', async () => {
    for (const blocked of [true, false]) {
      await fixture(async (f) => {
        f.blocked.value = blocked
        f.hooks.onCreate = async () => {
          const job = await f.job()
          await f.store.saveJobItems(f.jobId, [...job.lines, extra])
        }
        if (blocked) await assert.rejects(() => f.store.sendCustomerDocument(f.jobId, { kind: 'estimate' }), /do-not-text/i)
        else await f.store.sendCustomerDocument(f.jobId, { kind: 'estimate' })
        assertCleared(await f.job())
        const next = await makeBlockedLink(f)
        assert.equal(next.estimateSignToken, 'relink-token-2')
        assert.equal(f.created[1].line_items.length, 2)
      })
    }
  })
})
