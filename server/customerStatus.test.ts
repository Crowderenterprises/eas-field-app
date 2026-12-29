import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, test } from 'node:test'
import { createApp } from './app.ts'
import { customerStatusNote, opportunityStatusFor, writeCustomerStatusToHighLevel, type CustomerStatusCrmEntry } from './customerStatusCrm.ts'
import type { StoreData } from '../shared/types.ts'

const json = { 'content-type': 'application/json' }
const owner = { ...json, 'x-demo-role': 'owner' }
const office = { ...json, 'x-demo-role': 'office' }
const dispatcher = { ...json, 'x-demo-role': 'dispatcher' }
const tech = (techId: string) => ({ ...json, 'x-demo-role': 'technician', 'x-demo-tech': techId })

type Received = { auth: string; body: Record<string, any> }

async function hook() {
  const received: Received[] = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => { raw += chunk })
    req.on('end', () => {
      received.push({ auth: String(req.headers.authorization ?? ''), body: JSON.parse(raw || '{}') })
      res.statusCode = 200
      res.end('{}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  return { received, url: 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/hook', close: () => new Promise<void>((resolve) => server.close(() => resolve())) }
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
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'customer-status-')), 'store.json')
  const { app, store } = createApp(file) as { app: any; store: any }
  const server: Server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  closers.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
  return { base: 'http://127.0.0.1:' + (server.address() as AddressInfo).port, store }
}

async function j(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  const text = await res.text()
  let body: any = null
  try { body = JSON.parse(text) } catch { body = text }
  return { status: res.status, body }
}

async function boot(base: string, headers: Record<string, string> = owner) {
  const res = await j(base + '/api/bootstrap', { headers })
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

function post(base: string, jobId: string, headers: Record<string, string>, body: Record<string, unknown>) {
  return j(base + '/api/jobs/' + jobId + '/customer-status', { method: 'POST', headers, body: JSON.stringify(body) })
}

describe('Customer status (Update status menu)', () => {
  test('each option saves, keeps the job progress status, and never messages the customer', async () => {
    const { base } = await startApp()
    const data = await boot(base)
    const jobs = data.jobs.filter((job) => job.status === 'scheduled')
    assert.ok(jobs.length >= 5, 'seed has scheduled jobs')
    const cases: [string, Record<string, unknown>][] = [
      ['follow_up', { status: 'follow_up', date: '2027-01-05', quotedAmount: '321.30', note: 'Waiting on spouse' }],
      ['call_back', { status: 'call_back', date: '2027-01-06', time: '14:30', note: 'Call after 2' }],
      ['reschedule_needed', { status: 'reschedule_needed', date: '2027-01-08', time: '09:00', reason: 'Customer sick' }],
      ['lost', { status: 'lost', reason: 'Went with another company' }],
      ['cancelled', { status: 'cancelled', reason: 'Moving away' }],
    ]
    for (const [index, [status, body]] of cases.entries()) {
      const job = jobs[index]
      const res = await post(base, job.id, owner, body)
      assert.ok(res.status < 300, JSON.stringify(res.body))
      assert.equal(res.body.customerUpdate.status, status)
      if (status === 'cancelled') assert.equal(res.body.job.status, 'cancelled')
      else assert.equal(res.body.job.status, 'scheduled', 'progress status unchanged for ' + status)
    }
    const after = await boot(base)
    const follow = after.jobs.find((job) => job.id === jobs[0].id)!
    assert.equal(follow.customerUpdate?.quotedAmount, 321.3)
    assert.equal(follow.customerUpdate?.date, '2027-01-05')
    assert.equal(after.jobs.find((job) => job.id === jobs[1].id)?.customerUpdate?.time, '14:30')
    assert.equal(after.jobs.find((job) => job.id === jobs[3].id)?.customerUpdate?.reason, 'Went with another company')
    const activity = (after.activity ?? []).filter((row) => /Customer status/.test(row.text))
    assert.ok(activity.length >= 5)
    for (const row of activity) assert.match(row.text, /No customer text or email was sent/)
    // Clearing removes the customer status.
    const cleared = await post(base, jobs[0].id, owner, { status: 'cleared' })
    assert.equal(cleared.status, 200)
    assert.equal(cleared.body.customerUpdate, null)
    // Bad input is refused.
    assert.equal((await post(base, jobs[0].id, owner, { status: 'maybe' })).status, 400)
    assert.equal((await post(base, jobs[0].id, owner, { status: 'follow_up', date: 'next week' })).status, 400)
    assert.equal((await post(base, jobs[0].id, owner, { status: 'follow_up', quotedAmount: 'abc' })).status, 400)
  })

  test('owner, office, dispatcher and the assigned tech can update; other techs cannot', async () => {
    const { base } = await startApp()
    const data = await boot(base)
    const job = data.jobs.find((entry) => entry.status === 'scheduled' && entry.techId)!
    assert.equal((await post(base, job.id, owner, { status: 'follow_up' })).status, 200)
    assert.equal((await post(base, job.id, office, { status: 'call_back' })).status, 200)
    assert.equal((await post(base, job.id, dispatcher, { status: 'follow_up', date: '2027-01-05' })).status, 200)
    assert.equal((await post(base, job.id, tech(job.techId!), { status: 'call_back', date: '2027-01-07' })).status, 200)
    const otherTech = data.techs.find((entry) => entry.id !== job.techId)!
    const denied = await post(base, job.id, tech(otherTech.id), { status: 'lost' })
    assert.equal(denied.status, 403)
    const after = await boot(base)
    assert.equal(after.jobs.find((entry) => entry.id === job.id)?.customerUpdate?.status, 'call_back')
  })

  test('dispatcher never receives the quoted amount, and cannot overwrite it', async () => {
    const { base } = await startApp()
    const data = await boot(base)
    const job = data.jobs.find((entry) => entry.status === 'scheduled')!
    assert.equal((await post(base, job.id, owner, { status: 'follow_up', date: '2027-01-05', quotedAmount: 450 })).status, 200)
    const seen = await boot(base, dispatcher)
    const dispatcherJob = seen.jobs.find((entry) => entry.id === job.id)!
    assert.equal(dispatcherJob.customerUpdate?.status, 'follow_up')
    assert.equal('quotedAmount' in (dispatcherJob.customerUpdate ?? {}), false)
    assert.equal('customerStatusCrmQueue' in seen, false)
    assert.equal((await post(base, job.id, dispatcher, { status: 'follow_up', date: '2027-01-09', quotedAmount: 1 })).status, 200)
    const ownerView = await boot(base)
    assert.equal('customerStatusCrmQueue' in ownerView, false)
    const updated = ownerView.jobs.find((entry) => entry.id === job.id)!
    assert.equal(updated.customerUpdate?.quotedAmount, 450)
    assert.equal(updated.customerUpdate?.date, '2027-01-09')
  })

  test('Mister Brush jobs emit status_changed with status, date, amount and note', async () => {
    const target = await hook()
    closers.push(target.close)
    setEnv({ MB_SYNC_WEBHOOK_URL: target.url, MB_SYNC_WEBHOOK_SECRET: 'test-secret-value', MB_SYNC_RETRY_BASE_MS: '10', MB_SYNC_PHOTO_DEBOUNCE_MS: '300' })
    const { base } = await startApp()
    const data = await boot(base)
    const mb = data.jobs.find((job) => job.source === 'mister_brush' && job.status === 'scheduled')!
    const normal = data.jobs.find((job) => job.source !== 'mister_brush' && job.status === 'scheduled' && !job.doNotMessage)!
    assert.equal((await post(base, normal.id, owner, { status: 'follow_up', date: '2027-01-05' })).status, 200)
    assert.equal((await post(base, mb.id, owner, { status: 'follow_up', date: '2027-01-05', quotedAmount: 321, note: 'Wants to ask wife' })).status, 200)
    assert.ok(await waitFor(() => target.received.some((row) => row.body.type === 'status_changed')), 'status_changed delivered')
    const event = target.received.find((row) => row.body.type === 'status_changed')!.body
    assert.equal(event.job.id, mb.id)
    assert.deepEqual(event.statusChange, { status: 'follow_up', date: '2027-01-05', time: '', amount: 321, note: 'Wants to ask wife', reason: '' })
    assert.deepEqual(Object.keys(event).sort(), ['customer', 'discount', 'eventId', 'invoicePdfUrl', 'items', 'job', 'occurredAt', 'payment', 'photos', 'statusChange', 'total', 'type'].sort())
    assert.equal((await post(base, mb.id, owner, { status: 'call_back', date: '2027-01-06', time: '10:00', note: 'Call morning' })).status, 200)
    assert.ok(await waitFor(() => target.received.filter((row) => row.body.type === 'status_changed').length >= 2), 'second status_changed delivered')
    const second = target.received.filter((row) => row.body.type === 'status_changed')[1].body
    assert.deepEqual(second.statusChange, { status: 'call_back', date: '2027-01-06', time: '10:00', amount: null, note: 'Call morning', reason: '' })
    assert.equal((await post(base, mb.id, owner, { status: 'cleared' })).status, 200)
    assert.ok(await waitFor(() => target.received.filter((row) => row.body.type === 'status_changed').length >= 3), 'cleared status_changed delivered')
    assert.equal(target.received.filter((row) => row.body.type === 'status_changed')[2].body.statusChange.status, 'cleared')
    await new Promise((resolve) => setTimeout(resolve, 300))
    for (const row of target.received) assert.equal(row.body.job.id, mb.id, 'no event for a non-Mister Brush job')
  })
})

describe('Customer status HighLevel writes', () => {
  function fixture() {
    const job = { id: 'job_1', customerId: 'cust_1', jobNumber: 1114, status: 'scheduled', source: 'direct', lines: [] } as any
    const data = {
      jobs: [job],
      customers: [{ id: 'cust_1', name: 'Andre Gibbs' }],
      crmLinks: [
        { kind: 'contact', localId: 'cust_1', remoteId: 'contact_1' },
        { kind: 'opportunity', localId: 'job_1', remoteId: 'opp_1' },
        { kind: 'appointment', localId: 'job_1', remoteId: 'appt_1' },
      ],
    } as unknown as StoreData
    return { data, job }
  }

  function recorder() {
    const calls: { method: string; url: string; body: any }[] = []
    const fetchImpl = (async (url: any, init: any) => {
      calls.push({ method: init?.method ?? 'GET', url: String(url), body: init?.body ? JSON.parse(init.body) : null })
      return new Response('{}', { status: 200 })
    }) as typeof fetch
    return { calls, fetchImpl }
  }

  const env = { HIGHLEVEL_TOKEN: 'test-token', HIGHLEVEL_SEND: '1', SAMPLE_DATA: 'off' } as NodeJS.ProcessEnv

  function entry(status: CustomerStatusCrmEntry['status'], update: Partial<NonNullable<CustomerStatusCrmEntry['update']>> = {}): CustomerStatusCrmEntry {
    return {
      id: 'csc_1',
      jobId: 'job_1',
      status,
      update: status === 'cleared' ? null : { status: status as any, date: '', time: '', quotedAmount: null, note: '', reason: '', updatedAt: '', updatedBy: 'Owner', updatedRole: 'owner', ...update },
      createdAt: '',
      state: 'queued',
      attempts: 0,
      detail: '',
    }
  }

  test('follow up tags follow-up, adds a note, leaves the opportunity open, and touches no appointment or message', async () => {
    const { data } = fixture()
    const { calls, fetchImpl } = recorder()
    const result = await writeCustomerStatusToHighLevel(data, entry('follow_up', { date: '2027-01-05', quotedAmount: 321, note: 'Waiting' }), env, fetchImpl)
    assert.equal(result.ok, true)
    const tagPost = calls.find((call) => call.method === 'POST' && call.url.endsWith('/contacts/contact_1/tags'))
    assert.deepEqual(tagPost?.body, { tags: ['follow-up'] })
    const note = calls.find((call) => call.url.endsWith('/contacts/contact_1/notes'))
    assert.match(note?.body.body, /Customer status: Follow up/)
    assert.match(note?.body.body, /Follow up: 2027-01-05/)
    assert.match(note?.body.body, /Quoted amount: \$321\.00/)
    assert.match(note?.body.body, /Note: Waiting/)
    assert.match(note?.body.body, /No customer text or email was sent\./)
    assert.equal(calls.some((call) => call.url.includes('/opportunities/')), false)
    assert.equal(calls.some((call) => call.url.includes('/calendars/')), false)
    assert.equal(calls.some((call) => call.url.includes('/conversations/')), false)
  })

  test('lost marks the opportunity lost; cancelled marks it abandoned and only notes the appointment', async () => {
    assert.equal(opportunityStatusFor('lost'), 'lost')
    assert.equal(opportunityStatusFor('cancelled'), 'abandoned')
    assert.equal(opportunityStatusFor('call_back'), null)
    assert.equal(opportunityStatusFor('reschedule_needed'), null)
    const lost = recorder()
    await writeCustomerStatusToHighLevel(fixture().data, entry('lost', { reason: 'Too expensive' }), env, lost.fetchImpl)
    const lostOpp = lost.calls.find((call) => call.url.includes('/opportunities/'))
    assert.equal(lostOpp?.url, 'https://services.leadconnectorhq.com/opportunities/opp_1/status')
    assert.deepEqual(lostOpp?.body, { status: 'lost' })
    assert.ok(lost.calls.some((call) => call.method === 'POST' && call.body?.tags?.[0] === 'lost'))

    const cancelled = recorder()
    await writeCustomerStatusToHighLevel(fixture().data, entry('cancelled', { reason: 'Moving' }), env, cancelled.fetchImpl)
    assert.deepEqual(cancelled.calls.find((call) => call.url.includes('/opportunities/'))?.body, { status: 'abandoned' })
    assert.ok(cancelled.calls.some((call) => call.method === 'POST' && call.body?.tags?.[0] === 'cancelled'))
    assert.equal(cancelled.calls.some((call) => call.url.includes('/calendars/')), false)
    const note = cancelled.calls.find((call) => call.url.endsWith('/notes'))
    assert.match(note?.body.body, /appointment was not changed/)
    const removed = cancelled.calls.find((call) => call.method === 'DELETE')
    assert.deepEqual(removed?.body.tags, ['follow-up', 'call-back', 'reschedule-needed', 'lost'])
  })

  test('nothing is written when HIGHLEVEL_SEND is off or sample data is on', async () => {
    const off = recorder()
    const result = await writeCustomerStatusToHighLevel(fixture().data, entry('lost'), { ...env, HIGHLEVEL_SEND: '0' }, off.fetchImpl)
    assert.equal(result.skipped, true)
    const sample = recorder()
    await writeCustomerStatusToHighLevel(fixture().data, entry('lost'), { ...env, SAMPLE_DATA: 'on' }, sample.fetchImpl)
    assert.equal(off.calls.length + sample.calls.length, 0)
    const note = customerStatusNote(fixture().data, fixture().job, entry('call_back', { date: '2027-01-06', time: '14:30' }))
    assert.match(note.body, /Call back: 2027-01-06 14:30/)
  })
})
