import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { addDays } from '../shared/format.ts'
import { customerNeedsGeocode } from '../shared/routeMap.ts'
import { smsSendAllowed } from '../shared/showUp.ts'
import { createApp } from './app.ts'
import { createLiveStore, createSeed } from './seed.ts'
import { Store } from './store.ts'

function restore(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
}

function listen(file: string) {
  const { app } = createApp(file)
  const server = app.listen(0, '127.0.0.1')
  return new Promise<{ port: number; close: () => Promise<void> }>((resolve) => {
    server.once('listening', () => {
      const port = (server.address() as AddressInfo).port
      resolve({
        port,
        close: () => new Promise((done, reject) => server.close((err) => (err ? reject(err) : done()))),
      })
    })
  })
}

describe('demo customer seed', { concurrency: false }, () => {
  test('sample seed adds the demo customer and tomorrow job, and live seed does not', () => {
    const today = '2026-12-27'
    const sample = createSeed(today)
    const customer = sample.customers.find((entry) => entry.id === 'cust_demo_customer')
    const job = sample.jobs.find((entry) => entry.id === 'job_demo_customer')
    assert.ok(customer && job)
    assert.equal(customer.name, 'Demo Customer (Test)')
    assert.equal(customer.phone, '(305) 784-8543')
    assert.equal(customer.email, 'demo.customer.test@example.com')
    assert.equal(customer.line1, '3500 Peachtree Rd NE')
    assert.equal(customer.city, 'Atlanta')
    assert.equal(customer.state, 'GA')
    assert.equal(customer.zip, '30326')
    assert.equal(customer.lat, 33.852544)
    assert.equal(customer.lng, -84.361986)
    assert.equal(customerNeedsGeocode(customer, '3500 Peachtree Rd NE, Atlanta, GA 30326'), false)
    assert.equal(job.date, addDays(today, 1))
    assert.equal(job.start, '10:00')
    assert.equal(job.end, '12:00')
    assert.equal(job.status, 'scheduled')
    assert.equal(job.techId, null)
    assert.deepEqual(job.lines.map((line) => [line.name, line.price]), [
      ['Air duct cleaning', 349],
      ['Dryer vent cleaning', 129],
    ])
    const live = createLiveStore(today)
    assert.equal(live.customers.some((entry) => entry.id === 'cust_demo_customer'), false)
    assert.equal(live.jobs.some((entry) => entry.id === 'job_demo_customer'), false)
  })

  test('DEMO_TECH_USERS seeds technicians on boot and assigns the demo job only when sample data is on', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      DEMO_TECH_USERS: process.env.DEMO_TECH_USERS,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    delete process.env.DATABASE_URL
    process.env.SAMPLE_DATA = 'on'
    process.env.DEMO_TECH_USERS = JSON.stringify([
      { email: 'friend.sample@example.com', name: 'Friend', commission: 30 },
      { email: 'second.sample@example.com', name: 'Second Friend', commission: 25 },
    ])
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-demo-tech-'))
    const file = path.join(dir, 'store.json')
    try {
      const store = await Store.open(file)
      const boot = await store.bootstrap()
      const first = boot.googleAllowlist?.find((entry) => entry.email === 'friend.sample@example.com')
      const second = boot.googleAllowlist?.find((entry) => entry.email === 'second.sample@example.com')
      assert.equal(first?.role, 'technician')
      assert.equal(first?.name, 'Friend')
      assert.ok(first?.techId)
      assert.equal(second?.role, 'technician')
      const tech = boot.techs.find((entry) => entry.id === first?.techId)
      assert.equal(tech?.name, 'Friend')
      assert.equal(tech?.commissionRate, 0.3)
      assert.equal(boot.techs.find((entry) => entry.id === second?.techId)?.commissionRate, 0.25)
      assert.equal(boot.jobs.find((entry) => entry.id === 'job_demo_customer')?.techId, first?.techId)
      await store.close()

      delete process.env.DEMO_TECH_USERS
      const plainDir = mkdtempSync(path.join(tmpdir(), 'eas-demo-plain-'))
      const plain = await Store.open(path.join(plainDir, 'store.json'))
      const plainBoot = await plain.bootstrap()
      assert.equal(plainBoot.jobs.find((entry) => entry.id === 'job_demo_customer')?.techId, null)
      assert.equal(plainBoot.googleAllowlist?.some((entry) => entry.email === 'friend.sample@example.com'), false)
      await plain.close()

      process.env.SAMPLE_DATA = 'off'
      process.env.DEMO_TECH_USERS = JSON.stringify([{ email: 'friend.sample@example.com', name: 'Friend', commission: 30 }])
      const liveDir = mkdtempSync(path.join(tmpdir(), 'eas-demo-live-'))
      const live = await Store.open(path.join(liveDir, 'store.json'))
      const liveBoot = await live.bootstrap()
      assert.equal(liveBoot.customers.some((entry) => entry.id === 'cust_demo_customer'), false)
      assert.equal(liveBoot.techs.some((entry) => entry.name === 'Friend'), false)
      assert.equal(liveBoot.googleAllowlist?.some((entry) => entry.email === 'friend.sample@example.com'), false)
      await live.close()
    } finally {
      restore(previous)
    }
  })

  test('sample data does not text or email the demo customer phone', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      DEMO_TECH_USERS: process.env.DEMO_TECH_USERS,
    }
    process.env.SAMPLE_DATA = 'on'
    process.env.HIGHLEVEL_SEND = '1'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    delete process.env.DEMO_TECH_USERS
    assert.equal(smsSendAllowed({
      sampleDataOn: true,
      highlevelSend: true,
      contactId: 'contact_demo',
      phone: '(305) 784-8543',
    }), false)
    assert.equal(smsSendAllowed({
      sampleDataOn: false,
      highlevelSend: true,
      contactId: 'contact_demo',
      phone: '+13057848543',
    }), true)

    const dir = mkdtempSync(path.join(tmpdir(), 'eas-demo-send-'))
    const file = path.join(dir, 'store.json')
    const seeded = await Store.open(file)
    await seeded.bootstrap()
    await seeded.close()
    const disk = JSON.parse(readFileSync(file, 'utf8')) as { crmLinks: { kind: string; localId: string; remoteId: string }[]; jobs: { id: string; techId: string | null }[] }
    disk.crmLinks = [...(disk.crmLinks ?? []), { kind: 'contact', localId: 'cust_demo_customer', remoteId: 'contact_demo' }]
    const job = disk.jobs.find((entry) => entry.id === 'job_demo_customer')
    assert.ok(job)
    job!.techId = 'tech_marcus'
    writeFileSync(file, JSON.stringify(disk))

    const calls: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      calls.push(String(input))
      return original(input, init)
    }) as typeof fetch
    const { port, close } = await listen(file)
    const headers = { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_marcus' }
    try {
      const onMyWay = await fetch(`http://127.0.0.1:${port}/api/jobs/job_demo_customer/on-my-way`, { method: 'POST', headers, body: '{}' })
      assert.equal(onMyWay.status, 200)
      const onMyWayBody = await onMyWay.json() as { texted?: boolean; detail?: string }
      assert.equal(onMyWayBody.texted, false)
      const pay = await fetch(`http://127.0.0.1:${port}/api/jobs/job_demo_customer/pay-link/send`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'owner' },
        body: JSON.stringify({ origin: `http://127.0.0.1:${port}` }),
      })
      assert.equal(pay.status === 200 || pay.status === 400, true)
      const document = await fetch(`http://127.0.0.1:${port}/api/jobs/job_demo_customer/document/send`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'owner' },
        body: JSON.stringify({ kind: 'estimate', confirmSend: 'SEND' }),
      })
      assert.equal(document.status === 200 || document.status === 400, true)
      assert.equal(calls.some((url) => url.includes('/conversations/messages')), false)
      assert.equal(calls.some((url) => url.includes('/contacts/contact_demo')), false)
    } finally {
      globalThis.fetch = original
      await close()
      restore(previous)
    }
  })
})
