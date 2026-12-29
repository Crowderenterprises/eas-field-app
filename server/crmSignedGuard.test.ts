import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import type { Job, Payment, StoreData } from '../shared/types.ts'
import { collectMbSyncEvents, snapshotForMbSync, type MbSyncOutboxEntry } from './mbSync.ts'
import { loadCrmState } from './pilotCrm.ts'
import { createSeed } from './seed.ts'

const contactId = 'ppTtjka2TH9znhpRslsS'
const unrelatedNote = 'estimate-signed: EAS-20261229-004, total $1,470.00'
type Data = StoreData & { mbSyncOutbox?: MbSyncOutboxEntry[] }
const previousWebhook = process.env.MB_SYNC_WEBHOOK_URL

afterEach(() => {
  if (previousWebhook === undefined) delete process.env.MB_SYNC_WEBHOOK_URL
  else process.env.MB_SYNC_WEBHOOK_URL = previousWebhook
})

function fixture(source: Job['source'] = 'mister_brush'): { data: Data; job: Job } {
  const data = createSeed('2026-12-29') as Data
  const job = structuredClone(data.jobs[0])
  Object.assign(job, {
    id: 'job_hl_9kQU2oJyaL8uDoGhwWyZ',
    jobNumber: 1116,
    source,
    status: 'scheduled',
    completedAt: null,
    arrivedAt: null,
    onMyWaySentAt: null,
    paySignedAt: null,
    paySignName: '',
    paySignDataUrl: '',
    remoteSignedAt: null,
  })
  delete job.paymentUnknown
  data.jobs = [job]
  data.payments = []
  data.photos = []
  data.mbSyncOutbox = []
  data.crmLinks = [{ kind: 'contact', localId: job.customerId, remoteId: contactId, updatedAt: new Date().toISOString() }]
  return { data, job }
}

async function pull(data: Data, tags: string[], notes: string[] = []) {
  process.env.MB_SYNC_WEBHOOK_URL = 'http://127.0.0.1:1/unused-test-hook'
  const before = snapshotForMbSync(data)
  const fetchImpl: typeof fetch = async (input, init) => {
    assert.equal(init?.method ?? 'GET', 'GET')
    const url = String(input)
    if (url === 'https://services.leadconnectorhq.com/contacts/' + contactId + '/notes') {
      return new Response(JSON.stringify({ notes: notes.map((body) => ({ body })) }), { status: 200 })
    }
    assert.equal(url, 'https://services.leadconnectorhq.com/contacts/' + contactId)
    return new Response(JSON.stringify({ contact: { id: contactId, tags } }), { status: 200 })
  }
  await loadCrmState(data, { HIGHLEVEL_TOKEN: 'test-token' }, fetchImpl)
  collectMbSyncEvents(before, data)
  return data.mbSyncOutbox ?? []
}

function cash(job: Job): Payment {
  return {
    id: 'pay_test_cash', jobId: job.id, method: 'cash', status: 'succeeded', amount: 208, tip: 0,
    surcharge: 0, surchargePercent: 0, reference: 'TEST-CASH', brand: '', last4: '',
    createdAt: '2026-12-29T21:27:00.000Z', confirmedAt: '2026-12-29T21:27:00.000Z',
    recordedByName: 'Test', recordedByUserId: null,
  }
}

function secondJob(data: Data, job: Job, status: Job['status'] = 'scheduled') {
  const other = structuredClone(job)
  Object.assign(other, { id: 'job_second', jobNumber: 1117, source: 'direct', status, completedAt: status === 'completed' ? '2026-12-29T21:00:00.000Z' : null })
  data.jobs.push(other)
  return other
}

describe('CRM signature and payment inference', () => {
  test('signing a different estimate leaves completed, paid, unsigned EAS-1116 Mister Brush job unchanged and sends no event', async () => {
    const { data, job } = fixture()
    job.status = 'completed'
    job.completedAt = '2026-12-29T21:21:00.000Z'
    data.payments.push(cash(job))
    const before = structuredClone({ job, payments: data.payments })
    const events = await pull(data, ['mister brush', 'estimate-signed', 'paid-cash', 'job-completed'], [
      ['EAS job ' + job.id, 'status: completed', 'signed: no'].join('\n'),
      unrelatedNote,
      'Signed estimate for another EAS job',
    ])
    assert.deepEqual({ job, payments: data.payments }, before)
    assert.equal(job.paySignedAt, null)
    assert.deepEqual(events, [])
  })

  test('a single open direct job is still marked signed by the estimate-signed contact tag', async () => {
    const { data, job } = fixture('direct')
    await pull(data, ['estimate-signed'])
    assert.ok(job.paySignedAt)
    assert.equal(job.paySignName, 'Signed in CRM')
  })

  test('completed, cancelled, and paid jobs ignore inferred CRM signatures and payments', async () => {
    for (const source of ['direct', 'mister_brush'] as const) {
      for (const state of ['completed', 'cancelled', 'paid'] as const) {
        const { data, job } = fixture(source)
        if (state === 'paid') data.payments.push(cash(job))
        else job.status = state
        job.paymentUnknown = state !== 'paid'
        const before = structuredClone({ job, payments: data.payments })
        const events = await pull(data, ['estimate-signed', 'paid-cash'], ['Signed estimate EAS-1116', 'paid-cash EAS-1116'])
        assert.deepEqual({ job, payments: data.payments }, before, source + ' ' + state)
        assert.deepEqual(events.filter((event) => event.type !== 'cancelled'), [])
      }
    }
  })

  test('open Mister Brush jobs require a CRM note naming that exact job', async () => {
    for (const notes of [[], [unrelatedNote], ['Signed estimate for EAS job job_other'], ['Signed estimate EAS-11160'], ['paid-cash']]) {
      const { data, job } = fixture()
      const events = await pull(data, ['estimate-signed', 'paid-cash'], notes)
      assert.equal(job.paySignedAt, null)
      assert.equal(data.payments.length, 0)
      assert.deepEqual(events, [])
    }
    for (const identifier of ['EAS-1116', 'job_hl_9kQU2oJyaL8uDoGhwWyZ']) {
      const { data, job } = fixture()
      const events = await pull(data, ['estimate-signed'], ['estimate-signed for EAS job ' + identifier])
      assert.ok(job.paySignedAt)
      assert.deepEqual(events.map((event) => event.type), ['estimate_signed'])
    }
    const { data, job } = fixture()
    const events = await pull(data, [], ['paid-zelle EAS-1116'])
    assert.equal(data.payments.length, 1)
    assert.equal(data.payments[0].method, 'zelle')
    assert.deepEqual(events.map((event) => event.type), ['payment_received'])
    assert.equal(job.paySignedAt, null)
  })

  test('bare contact tags apply only when there is exactly one open job', async () => {
    const single = fixture('direct')
    secondJob(single.data, single.job, 'completed')
    await pull(single.data, ['estimate-signed', 'paid-cash'])
    assert.ok(single.job.paySignedAt)
    assert.equal(single.data.payments.length, 1)
    assert.equal(single.data.payments[0].jobId, single.job.id)

    const multiple = fixture('direct')
    secondJob(multiple.data, multiple.job)
    await pull(multiple.data, ['estimate-signed', 'paid-cash'], ['EAS job ' + multiple.job.id])
    for (const job of multiple.data.jobs) assert.equal(job.paySignedAt, null)
    assert.equal(multiple.data.payments.length, 0)
  })
})
