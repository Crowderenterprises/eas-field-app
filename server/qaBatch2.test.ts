import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { settlementReport, jobMoney } from '../shared/selectors.ts'
import { createApp } from './app.ts'
import { applyImportedAppointments } from './highlevelImport.ts'
import { withLockedDocument, type Db } from './postgres.ts'
import { createSeed } from './seed.ts'
import { Store } from './store.ts'

const PARTNER_RE = /mister[\s_-]*brush|misterBrushSplit/i

function listen(file: string) {
  const { app, store } = createApp(file)
  const server = app.listen(0, '127.0.0.1')
  return new Promise<{ port: number; store: Store; close: () => Promise<void> }>((resolve) => {
    server.once('listening', () => {
      const port = (server.address() as AddressInfo).port
      resolve({
        port,
        store,
        close: () => new Promise((done, reject) => server.close((err) => (err ? reject(err) : done()))),
      })
    })
  })
}

async function reqJson(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  const body = await res.json() as Record<string, unknown>
  return { status: res.status, body, text: JSON.stringify(body) }
}

describe('QA batch 2: Mister Brush privacy, owner breakdown, no-op writes, import guard, $0 jobs', { concurrency: false }, () => {
  test('dispatcher and tech bootstrap + tech CSV hide Mister Brush and tech MB lines hide math breakdown', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-qa2-privacy-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const techHeaders = { 'x-demo-role': 'technician', 'x-demo-tech': 'tech_alicia' }
      const techBoot = await reqJson(`${base}/api/bootstrap`, { headers: techHeaders })
      assert.equal(techBoot.status, 200)
      assert.equal(PARTNER_RE.test(techBoot.text), false)

      const aliciaPay = (techBoot.body.techPay as Array<{
        techId: string
        lines: Array<{ jobId: string; commission: number; amount: number; rate: number; commissionBase: number; partner: number; hideBreakdown?: boolean }>
      }>).find((entry) => entry.techId === 'tech_alicia')
      const linaLine = aliciaPay?.lines.find((line) => line.jobId === 'job_lina')
      assert.ok(linaLine, 'expected paid MB job line on tech statement')
      assert.equal(linaLine.hideBreakdown, true)
      assert.equal(linaLine.partner, 0)
      assert.equal(linaLine.rate, 0)
      assert.equal(linaLine.commissionBase, 0)
      assert.equal(linaLine.amount, 0)
      assert.ok(linaLine.commission > 0)

      // Tech payouts CSV must not mention Mister Brush or show services/calculation on MB jobs
      const weekStart = (aliciaPay as unknown as { weekStart?: string })?.weekStart || '2026-12-14'
      const csvRes = await fetch(`${base}/api/payouts.csv?start=${encodeURIComponent(weekStart)}&techId=tech_alicia`, { headers: techHeaders })
      assert.equal(csvRes.status, 200)
      const csvText = await csvRes.text()
      assert.equal(PARTNER_RE.test(csvText), false)

      // Dispatcher (Naomi) bootstrap must never mention Mister Brush anywhere
      const dispBoot = await reqJson(`${base}/api/bootstrap`, { headers: { 'x-demo-role': 'dispatcher' } })
      assert.equal(dispBoot.status, 200)
      assert.equal(PARTNER_RE.test(dispBoot.text), false)
      const dispCamila = (dispBoot.body.jobs as Array<{ id: string; source: string; doNotMessage?: boolean; officeNotes: string }>).find((job) => job.id === 'job_camila')
      assert.equal(dispCamila?.source, 'direct')
      assert.equal(dispCamila?.doNotMessage, true)
      assert.equal(PARTNER_RE.test(dispCamila?.officeNotes ?? ''), false)
    } finally {
      await close()
    }
  })

  test('owner settlementReport returns per-job and weekly MB share, tech pay, and owner keeps', () => {
    const data = createSeed('2026-12-28')
    data.settings.misterBrushSplit = 0.5
    data.techs = [
      { id: 'tech_ben', name: 'Ben', phone: '', areas: [], active: true, color: '#111', payMode: 'percent', commissionRate: 1, flatByItem: {}, tipsEnabled: true, tipSplit: 'tech', tipTechShare: 1 },
      { id: 'tech_alex', name: 'Alex', phone: '', areas: [], active: true, color: '#222', payMode: 'percent', commissionRate: 0.3, flatByItem: {}, tipsEnabled: true, tipSplit: 'tech', tipTechShare: 1 },
    ]
    data.jobs = [
      {
        ...data.jobs[0],
        id: 'mb_alex',
        jobNumber: 2001,
        techId: 'tech_alex',
        date: '2026-12-28',
        status: 'completed',
        source: 'mister_brush',
        payTerms: null,
        lines: [{ ...data.jobs[0].lines[0], price: 200 }],
      },
      {
        ...data.jobs[0],
        id: 'mb_ben',
        jobNumber: 2002,
        techId: 'tech_ben',
        date: '2026-12-29',
        status: 'completed',
        source: 'mister_brush',
        payTerms: null,
        lines: [{ ...data.jobs[0].lines[0], price: 200 }],
      },
    ]
    data.payments = [
      {
        id: 'p_alex',
        jobId: 'mb_alex',
        amount: 200,
        tip: 20,
        surcharge: 0,
        surchargePercent: 0,
        method: 'card',
        brand: 'Visa',
        last4: '4242',
        status: 'succeeded',
        reference: '',
        confirmedAt: '2026-12-28T16:00:00.000Z',
        recordedByName: 'Office',
        recordedByUserId: null,
        createdAt: '2026-12-28T16:00:00.000Z',
      },
      {
        id: 'p_ben',
        jobId: 'mb_ben',
        amount: 200,
        tip: 0,
        surcharge: 0,
        surchargePercent: 0,
        method: 'card',
        brand: 'Visa',
        last4: '4242',
        status: 'succeeded',
        reference: '',
        confirmedAt: '2026-12-29T16:00:00.000Z',
        recordedByName: 'Office',
        recordedByUserId: null,
        createdAt: '2026-12-29T16:00:00.000Z',
      },
    ]
    const report = settlementReport(data, '2026-12-28', '2027-01-03')
    assert.equal(report.collected, 400)
    assert.equal(report.owed, 200)
    assert.equal(report.techPay, 130)
    assert.equal(report.ownerKeeps, 70)

    const alexRow = report.rows.find((r) => r.job.id === 'mb_alex')
    assert.ok(alexRow)
    assert.equal(alexRow.owed, 100)
    assert.equal(alexRow.techPay, 30)
    assert.equal(alexRow.ownerKeeps, 70)

    const benRow = report.rows.find((r) => r.job.id === 'mb_ben')
    assert.ok(benRow)
    assert.equal(benRow.owed, 100)
    assert.equal(benRow.techPay, 100)
    assert.equal(benRow.ownerKeeps, 0)
  })

  test('withLockedDocument skips UPDATE on no-op writes and writes once on real changes', async () => {
    const seed = createSeed('2026-12-28')
    let version = 10
    let updateCalls = 0
    const mockDb: Db = {
      async query(sql: string) {
        if (sql.includes('SELECT id FROM schema_migrations')) return { rows: [{ id: 'done' }], rowCount: 1 }
        if (sql.includes('FOR UPDATE')) return { rows: [{ document: structuredClone(seed), version }], rowCount: 1 }
        if (sql.includes('UPDATE app_document')) {
          updateCalls += 1
          version += 1
          return { rows: [], rowCount: 1 }
        }
        return { rows: [], rowCount: 0 }
      },
      async end() {},
    }
    await withLockedDocument(mockDb, (current) => ({ data: current!, result: 'noop' }))
    assert.equal(updateCalls, 0)
    assert.equal(version, 10)

    await withLockedDocument(mockDb, (current) => {
      current!.settings.misterBrushSplit = 0.45
      return { data: current!, result: 'changed' }
    })
    assert.equal(updateCalls, 1)
    assert.equal(version, 11)
  })

  test('Store.open under node:test ignores a real DATABASE_URL unless GOLIVE_TEST_DATABASE_URL matches', async () => {
    const prevDb = process.env.DATABASE_URL
    const prevGoLive = process.env.GOLIVE_TEST_DATABASE_URL
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-qa2-dbguard-'))
    process.env.DATABASE_URL = 'postgresql://invalid-host-should-never-be-contacted:5432/prod'
    delete process.env.GOLIVE_TEST_DATABASE_URL
    try {
      const store = await Store.open(path.join(dir, 'store.json'))
      assert.ok(store)
      await store.close()
    } finally {
      if (prevDb == null) delete process.env.DATABASE_URL
      else process.env.DATABASE_URL = prevDb
      if (prevGoLive == null) delete process.env.GOLIVE_TEST_DATABASE_URL
      else process.env.GOLIVE_TEST_DATABASE_URL = prevGoLive
    }
  })

  test('one job assignment creates one calendar outbox entry', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-qa2-assign-'))
    const { port, store, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const office = { 'x-demo-role': 'office', 'content-type': 'application/json' }
      const beforeOutbox = (await store.calendarPreview()).length
      const boot = await reqJson(`${base}/api/bootstrap`, { headers: office })
      const job = (boot.body.jobs as Array<{ id: string; techId: string | null }>)[0]
      const nextTech = job.techId === 'tech_marcus' ? 'tech_alicia' : 'tech_marcus'
      const res = await reqJson(`${base}/api/jobs/${job.id}`, {
        method: 'PATCH',
        headers: office,
        body: JSON.stringify({ techId: nextTech }),
      })
      assert.equal(res.status, 200)
      const afterOutbox = (await store.calendarPreview()).length
      assert.equal(afterOutbox - beforeOutbox, 1)
    } finally {
      await close()
    }
  })

  test('HighLevel import infers service from contact notes and never overwrites edited lines on existing jobs', () => {
    const data = createSeed('2026-12-28')
    data.jobs = []
    data.customers = []
    data.crmLinks = []
    const now = new Date('2026-12-28T05:00:00.000Z')
    const events = [
      {
        id: 'ev_duct_contact',
        calendarId: 'wEAEErenKMTa4CU0Z6ae',
        contactId: 'c_duct',
        startTime: '2026-12-28T14:00:00.000Z',
        endTime: '2026-12-28T15:00:00.000Z',
        title: 'Mister Brush Appointment',
      },
    ]
    const contacts = new Map([
      ['c_duct', { id: 'c_duct', name: 'Charles Smith', notes: 'Air duct cleaning $139 coupon' }],
    ])
    const first = applyImportedAppointments(data, events, contacts, now, { SAMPLE_DATA: 'off' })
    assert.equal(first.created, 1)
    assert.equal(data.jobs[0].lines[0].catalogId, 'cat_duct')

    // Now customize the job lines and price (as done for tomorrow's real jobs) and re-run pull
    data.jobs[0].lines[0].price = 139
    data.jobs[0].lines[0].name = 'Air duct cleaning'
    const second = applyImportedAppointments(data, events, contacts, now, { SAMPLE_DATA: 'off' })
    assert.equal(second.created, 0)
    assert.equal(data.jobs[0].lines[0].price, 139)
    assert.equal(data.jobs[0].lines[0].catalogId, 'cat_duct')
  })

  test('$0 job has zero balance and can be completed without a payment step', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-qa2-zero-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const office = { 'x-demo-role': 'office', 'content-type': 'application/json' }
      const boot = await reqJson(`${base}/api/bootstrap`, { headers: office })
      const job = (boot.body.jobs as Array<{ id: string; status: string; lines: Array<{ id: string }> }>).find((j) => j.status === 'scheduled')!
      // Set price to $0
      const lineRes = await reqJson(`${base}/api/jobs/${job.id}/lines`, {
        method: 'POST',
        headers: office,
        body: JSON.stringify({ lines: [{ id: job.lines[0].id, name: 'Free callback repair', price: 0, quantity: 1, unit: 'job', description: '', standardPrice: 0, changedFromStandard: false, partsMaterials: false, checklist: [] }] }),
      })
      assert.equal(lineRes.status, 200)
      const arrived = await reqJson(`${base}/api/jobs/${job.id}/arrived`, { method: 'POST', headers: office, body: '{}' })
      assert.equal(arrived.status, 200)
      const done = await reqJson(`${base}/api/jobs/${job.id}/status`, {
        method: 'POST',
        headers: office,
        body: JSON.stringify({ status: 'completed' }),
      })
      assert.equal(done.status, 200)
      assert.equal(done.body.status, 'completed')
      const afterBoot = await reqJson(`${base}/api/bootstrap`, { headers: office })
      const updatedJob = (afterBoot.body.jobs as Array<{ id: string; lines: Array<{ price: number }> }>).find((j) => j.id === job.id)!
      const money = jobMoney(afterBoot.body as unknown as Parameters<typeof jobMoney>[0], updatedJob as unknown as Parameters<typeof jobMoney>[1])
      assert.equal(money.price, 0)
      assert.equal(money.balance, 0)
    } finally {
      await close()
    }
  })

  test('an appointment that is already cancelled is not counted as cancelled again on the next pull', () => {
    const data = createSeed('2026-12-28')
    data.jobs = []
    data.customers = []
    data.crmLinks = []
    const now = new Date('2026-12-28T05:00:00.000Z')
    const events = [
      {
        id: 'ev_cancelled_once',
        calendarId: 'wEAEErenKMTa4CU0Z6ae',
        contactId: 'c_cancelled',
        startTime: '2026-12-28T14:00:00.000Z',
        endTime: '2026-12-28T17:00:00.000Z',
        title: 'Mister Brush Appointment',
        appointmentStatus: 'cancelled',
      },
    ]
    const contacts = new Map([
      ['c_cancelled', { id: 'c_cancelled', name: 'Cancelled Customer', notes: '' }],
    ])
    const first = applyImportedAppointments(data, events, contacts, now, { SAMPLE_DATA: 'off' })
    assert.equal(first.created, 1)
    assert.equal(data.jobs[0].status, 'cancelled')
    const before = JSON.stringify(data)
    const second = applyImportedAppointments(data, events, contacts, now, { SAMPLE_DATA: 'off' })
    assert.equal(second.created, 0)
    assert.equal(second.updated, 0)
    assert.equal(second.cancelled, 0)
    assert.equal(JSON.stringify(data), before)
  })
})
