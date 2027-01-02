import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { createApp } from './app.ts'
import { dispatcherMayCall, dispatcherMayOpenPage } from './dispatchScope.ts'
import { SAMPLE_HOMES } from './seed.ts'

function listen(file: string) {
  const { app } = createApp(file)
  const server = app.listen(0, '127.0.0.1')
  return new Promise<{ port: number; close: () => Promise<void> }>((resolve) => {
    server.once('listening', () => {
      const port = (server.address() as AddressInfo).port
      resolve({ port, close: () => new Promise((done, reject) => server.close((err) => (err ? reject(err) : done()))) })
    })
  })
}

async function j(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  const text = await res.text()
  let body: Record<string, unknown> = {}
  try { body = text ? JSON.parse(text) as Record<string, unknown> : {} } catch { body = { raw: text } }
  return { status: res.status, body, text }
}

const MONEY_KEYS = ['price', 'amount', 'tip', 'commission', 'commissionRate', 'balance', 'total', 'surcharge', 'revenue', 'earned', 'paidOut', 'signedTotal', 'standardPrice', 'misterBrushSplit']
function moneyHits(value: unknown, pathName = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((entry, index) => moneyHits(entry, `${pathName}[${index}]`))
  if (!value || typeof value !== 'object') return []
  const hits: string[] = []
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (MONEY_KEYS.includes(key)) hits.push(`${pathName}.${key}`)
    hits.push(...moneyHits(entry, `${pathName}.${key}`))
  }
  return hits
}

const dispatcher = { 'content-type': 'application/json', 'x-demo-role': 'dispatcher' }
const office = { 'content-type': 'application/json', 'x-demo-role': 'office' }

describe('dispatcher access: Jobs, Dispatch, Routes, Customers, New job', { concurrency: false }, () => {
  test('page and API rules allow only the four dispatcher areas', () => {
    for (const page of ['/', '/office/jobs', '/office/dispatch', '/office/route', '/office/customers', '/office/jobs/new', '/office/jobs/job_helen']) {
      assert.equal(dispatcherMayOpenPage(page), true, page)
    }
    for (const page of ['/office', '/office/money', '/office/settings', '/office/team', '/office/settlement', '/office/catalog', '/office/admin', '/office/users', '/week', '/jobs/job_helen', '/money']) {
      assert.equal(dispatcherMayOpenPage(page), false, page)
    }
    assert.equal(dispatcherMayCall('POST', '/api/jobs'), true)
    assert.equal(dispatcherMayCall('POST', '/api/customers'), true)
    assert.equal(dispatcherMayCall('PATCH', '/api/customers/cust_1'), true)
    assert.equal(dispatcherMayCall('DELETE', '/api/jobs/job_helen'), false)
    assert.equal(dispatcherMayCall('POST', '/api/jobs/job_helen/on-my-way'), false)
  })

  test('dispatcher can create and edit jobs and customers, and finance stays closed', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-dispatcher-access-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const boot = await j(`${base}/api/bootstrap`, { headers: dispatcher })
      assert.equal(boot.status, 200)
      const catalog = boot.body.catalog as { id: string; price: number }[]
      const customers = boot.body.customers as { id: string; name: string }[]
      const service = catalog[0]
      assert.ok(service)
      assert.ok(!service.price)

      const createdCustomer = await j(`${base}/api/customers`, {
        method: 'POST',
        headers: dispatcher,
        body: JSON.stringify({ name: 'TEST Dispatcher Customer', phone: '(404) 555-0199', line1: '1 Test St', city: 'Atlanta', zip: '30303', email: '' }),
      })
      assert.equal(createdCustomer.status, 200, createdCustomer.text)
      const customerId = String(createdCustomer.body.id)

      const edited = await j(`${base}/api/customers/${customerId}`, {
        method: 'PATCH',
        headers: dispatcher,
        body: JSON.stringify({ phone: '(404) 555-0188', notes: 'TEST note' }),
      })
      assert.equal(edited.status, 200, edited.text)
      assert.equal(edited.body.phone, '(404) 555-0188')

      const createdJob = await j(`${base}/api/jobs`, {
        method: 'POST',
        headers: dispatcher,
        body: JSON.stringify({ customerId, date: String(boot.body.today), start: '09:00', end: '11:00', techId: null, catalogIds: [service.id] }),
      })
      assert.equal(createdJob.status, 200, createdJob.text)
      const jobId = String(createdJob.body.id)
      assert.equal(createdJob.body.source, 'direct')

      const ownerView = await j(`${base}/api/bootstrap`, { headers: office })
      const stored = (ownerView.body.jobs as { id: string; lines: { price: number }[] }[]).find((job) => job.id === jobId)
      assert.ok(stored)
      assert.ok(stored.lines[0].price > 0, 'catalog price is kept even though the dispatcher never sees prices')

      const routeAssign = await j(`${base}/api/jobs/${jobId}`, {
        method: 'PATCH',
        headers: dispatcher,
        body: JSON.stringify({ techId: null }),
      })
      assert.equal(routeAssign.status, 200, routeAssign.text)
      assert.deepEqual(moneyHits(routeAssign.body), [])
      assert.equal(/mister/i.test(routeAssign.text), false)

      const noteEdit = await j(`${base}/api/jobs/${jobId}`, {
        method: 'PATCH',
        headers: dispatcher,
        body: JSON.stringify({ officeNotes: 'TEST dispatcher note', customerId: customers[0].id, start: '10:00', end: '12:00' }),
      })
      assert.equal(noteEdit.status, 200, noteEdit.text)
      assert.equal(noteEdit.body.officeNotes, 'TEST dispatcher note')
      assert.equal(noteEdit.body.start, '10:00')

      const deniedCalls: [string, string][] = [
        ['GET', '/api/pay-admin'],
        ['GET', '/api/unmatched'],
        ['GET', '/api/audit'],
        ['GET', '/api/payouts.csv'],
        ['POST', '/api/payouts'],
        ['POST', '/api/settlements'],
        ['POST', '/api/cash-handoffs'],
        ['PATCH', '/api/settings'],
        ['POST', '/api/catalog'],
        ['GET', '/api/auth/google/allowlist'],
        ['DELETE', `/api/jobs/${jobId}`],
        ['POST', `/api/jobs/${jobId}/payments/cash`],
        ['POST', `/api/jobs/${jobId}/on-my-way`],
        ['GET', '/api/export/jobs'],
      ]
      for (const [method, pathName] of deniedCalls) {
        const denied = await j(`${base}${pathName}`, { method, headers: dispatcher, body: method === 'GET' ? undefined : '{}' })
        assert.equal(denied.status, 403, `${method} ${pathName} -> ${denied.status}`)
      }

      for (const page of ['/office/money', '/office/settings', '/office/team', '/office', '/week']) {
        const denied = await fetch(`${base}${page}`, { headers: { 'x-demo-role': 'dispatcher' } })
        assert.equal(denied.status, 403, page)
      }
      for (const page of ['/office/jobs', '/office/dispatch', '/office/route', '/office/customers', '/office/jobs/new']) {
        const allowed = await fetch(`${base}${page}`, { headers: { 'x-demo-role': 'dispatcher' } })
        assert.notEqual(allowed.status, 403, page)
      }
      const ownerPage = await fetch(`${base}/office/money`, { headers: { 'x-demo-role': 'office' } })
      assert.notEqual(ownerPage.status, 403)
    } finally {
      await close()
    }
  })

  test('dispatcher never receives a technician home street address, but keeps the map start point', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-dispatcher-home-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    const owner = { 'content-type': 'application/json', 'x-demo-role': 'owner' }
    try {
      const boot = await j(`${base}/api/bootstrap`, { headers: dispatcher })
      assert.equal(boot.status, 200)
      const techs = boot.body.techs as { id: string; homeAddress?: string; homeLat?: number; homeLng?: number; homeSet?: boolean }[]
      assert.ok(techs.length > 0)
      for (const tech of techs) assert.equal('homeAddress' in tech, false, tech.id)
      for (const home of Object.values(SAMPLE_HOMES)) assert.equal(boot.text.includes(home.homeAddress), false, home.homeAddress)
      assert.equal(boot.text.includes('Sample home'), false)
      const marcus = techs.find((tech) => tech.id === 'tech_marcus')
      assert.equal(marcus?.homeLat, SAMPLE_HOMES.tech_marcus.homeLat)
      assert.equal(marcus?.homeLng, SAMPLE_HOMES.tech_marcus.homeLng)
      assert.equal(marcus?.homeSet, true)

      const today = String(boot.body.today)
      const optimize = await j(`${base}/api/dispatch/optimize?techId=tech_marcus&date=${today}`, { headers: dispatcher })
      assert.equal(optimize.text.includes('Sample home'), false)
      const hints = await j(`${base}/api/office/assign-hints`, { headers: dispatcher })
      assert.equal(hints.text.includes('Sample home'), false)
      const customers = await j(`${base}/api/office/customers`, { headers: dispatcher })
      assert.equal(customers.text.includes('Sample home'), false)

      const ownerBoot = await j(`${base}/api/bootstrap`, { headers: owner })
      const ownerMarcus = (ownerBoot.body.techs as { id: string; homeAddress?: string }[]).find((tech) => tech.id === 'tech_marcus')
      assert.equal(ownerMarcus?.homeAddress, SAMPLE_HOMES.tech_marcus.homeAddress)
      const techBoot = await j(`${base}/api/bootstrap`, { headers: { 'x-demo-role': 'technician', 'x-demo-tech': 'tech_marcus' } })
      assert.equal((techBoot.body.techs as { id: string; homeAddress?: string }[]).find((tech) => tech.id === 'tech_marcus')?.homeAddress, SAMPLE_HOMES.tech_marcus.homeAddress)
    } finally {
      await close()
    }
  })
})
