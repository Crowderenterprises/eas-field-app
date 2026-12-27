import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import { cashHeldBy } from '../shared/cashPay.ts'
import { liveRibbonText } from '../shared/liveRibbon.ts'
import { techShortName } from '../shared/names.ts'
import { jobPrice } from '../shared/selectors.ts'
import type { Payment, StoreData } from '../shared/types.ts'
import { createApp } from './app.ts'
import { createSeed } from './seed.ts'
import { renameOwnerTech, Store } from './store.ts'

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

async function j(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  const text = await res.text()
  const body = text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) as Record<string, unknown> : { raw: text }
  return { status: res.status, body, text }
}

const office = { 'content-type': 'application/json', 'x-demo-role': 'office' }
const alicia = { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_alicia' }
const dispatcher = { 'content-type': 'application/json', 'x-demo-role': 'dispatcher' }
const signPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

function paidCash(jobId: string, amount: number): Payment {
  return {
    id: 'pay_backfill',
    jobId,
    method: 'cash',
    status: 'succeeded',
    amount,
    tip: 0,
    surcharge: 0,
    surchargePercent: 0,
    reference: 'CASH-BACKFILL',
    brand: 'Cash',
    last4: '',
    createdAt: '2026-12-26T15:00:00.000Z',
    confirmedAt: '2026-12-26T15:00:00.000Z',
    recordedByName: 'Alicia Nguyen',
    recordedByUserId: null,
  }
}

describe('live pilot fixes', { concurrency: false }, () => {
  test('honorific tech names stay whole and cash labels use them', () => {
    assert.equal(techShortName('Devin Brooks'), 'Devin')
    assert.equal(techShortName('Mr. Crowder'), 'Mr. Crowder')
    assert.equal(techShortName('Dr. Smith'), 'Dr. Smith')
    assert.equal(techShortName('Ben'), 'Ben')
    assert.equal(techShortName(''), 'the technician')
    const data = createSeed('2026-12-26')
    const tech = data.techs.find((entry) => entry.id === 'tech_alicia')!
    tech.name = 'Mr. Crowder'
    const job = data.jobs.find((entry) => entry.id === 'job_andre')!
    data.payments.push(paidCash(job.id, jobPrice(job)))
    assert.equal(cashHeldBy(data, job), 'Paid — cash (held by Mr. Crowder)')
  })

  test('live ribbon follows customer texts and live charges', () => {
    assert.equal(liveRibbonText({ sampleData: true }), 'Sample data · nothing is sent or charged')
    assert.equal(liveRibbonText({ sampleData: false, customerTexts: false }), 'Live jobs · nothing is texted')
    assert.equal(liveRibbonText({ sampleData: false, customerTexts: true, liveCharges: true }), 'Live · real charges and customer texts on')
    assert.equal(liveRibbonText({ sampleData: false, customerTexts: true, liveCharges: false }), 'Live · customer texts on')
  })

  test('cash on a started signed job completes it and unlocks the review request', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-complete-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const signed = await j(`${base}/api/jobs/job_andre/sign`, {
        method: 'POST',
        headers: alicia,
        body: JSON.stringify({ signatureName: 'Andre', signatureDataUrl: signPng }),
      })
      assert.equal(signed.status, 200)

      const partial = await j(`${base}/api/jobs/job_andre/payments/cash`, {
        method: 'POST',
        headers: alicia,
        body: JSON.stringify({ amount: 20 }),
      })
      assert.equal(partial.status, 200)
      const afterPartial = await j(`${base}/api/bootstrap`, { headers: office })
      const partialJob = (afterPartial.body.jobs as { id: string; status: string; completedAt?: string | null }[]).find((job) => job.id === 'job_andre')
      assert.equal(partialJob?.status, 'started')
      assert.equal(partialJob?.completedAt ?? null, null)

      const rest = await j(`${base}/api/jobs/job_andre/payments/cash`, {
        method: 'POST',
        headers: alicia,
        body: JSON.stringify({}),
      })
      assert.equal(rest.status, 200)
      const boot = await j(`${base}/api/bootstrap`, { headers: office })
      const job = (boot.body.jobs as { id: string; status: string; completedAt?: string | null }[]).find((entry) => entry.id === 'job_andre')
      assert.equal(job?.status, 'completed')
      assert.ok(job?.completedAt)
      const activity = (boot.body.activity as { jobId: string; text: string }[]).some((entry) => entry.jobId === 'job_andre' && /marked completed/i.test(entry.text))
      assert.equal(activity, true)

      const review = await j(`${base}/api/reviews`, {
        method: 'POST',
        headers: alicia,
        body: JSON.stringify({ jobId: 'job_andre' }),
      })
      assert.equal(review.status, 200)
      assert.notEqual(review.body.error, 'Finish the job before asking for a review.')
    } finally {
      await close()
    }
  })

  test('pending Zelle does not complete a started job, and the office confirm does', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-zelle-complete-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const signed = await j(`${base}/api/jobs/job_andre/sign`, {
        method: 'POST',
        headers: alicia,
        body: JSON.stringify({ signatureName: 'Andre', signatureDataUrl: signPng }),
      })
      assert.equal(signed.status, 200)
      const pending = await j(`${base}/api/jobs/job_andre/payments/zelle`, {
        method: 'POST',
        headers: alicia,
        body: JSON.stringify({}),
      })
      assert.equal(pending.status, 200)
      const waiting = await j(`${base}/api/bootstrap`, { headers: office })
      assert.equal((waiting.body.jobs as { id: string; status: string }[]).find((job) => job.id === 'job_andre')?.status, 'started')

      const confirmed = await j(`${base}/api/jobs/job_andre/payments/zelle-received`, {
        method: 'POST',
        headers: office,
        body: JSON.stringify({}),
      })
      assert.equal(confirmed.status, 200)
      const done = await j(`${base}/api/bootstrap`, { headers: office })
      assert.equal((done.body.jobs as { id: string; status: string }[]).find((job) => job.id === 'job_andre')?.status, 'completed')
    } finally {
      await close()
    }
  })

  test('a started job that is already paid is completed on the next load', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-backfill-'))
    const file = path.join(dir, 'store.json')
    const data = createSeed('2026-12-26')
    const job = data.jobs.find((entry) => entry.id === 'job_andre')!
    data.payments.push(paidCash(job.id, jobPrice(job)))
    writeFileSync(file, JSON.stringify(data))
    const store = await Store.open(file)
    const boot = await store.bootstrap()
    const saved = (boot.jobs as { id: string; status: string; completedAt?: string | null }[]).find((entry) => entry.id === 'job_andre')
    assert.equal(saved?.status, 'completed')
    assert.ok(saved?.completedAt)
  })

  test('Mark job complete finishes a started job that will be paid later', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-manual-complete-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const before = await j(`${base}/api/reviews`, {
        method: 'POST',
        headers: alicia,
        body: JSON.stringify({ jobId: 'job_andre' }),
      })
      assert.equal(before.status, 400)
      const done = await j(`${base}/api/jobs/job_andre/status`, {
        method: 'POST',
        headers: alicia,
        body: JSON.stringify({ status: 'completed' }),
      })
      assert.equal(done.status, 200)
      assert.equal((done.body as { status: string }).status, 'completed')
      const review = await j(`${base}/api/reviews`, {
        method: 'POST',
        headers: alicia,
        body: JSON.stringify({ jobId: 'job_andre' }),
      })
      assert.equal(review.status, 200)
    } finally {
      await close()
    }
  })

  test('tech_crowder named Mr. Crowder is renamed to Ben once', async () => {
    const data = createSeed('2026-12-26')
    data.techs.push({
      id: 'tech_crowder',
      name: 'Mr. Crowder',
      phone: '',
      commissionRate: 0.3,
      color: '#1B354B',
      active: true,
      payMode: 'percent',
      flatByItem: {},
      tipsEnabled: true,
      tipSplit: 'tech',
      tipTechShare: 1,
      areas: [],
    })
    data.googleAllowlist.push({
      id: 'gacc_ben',
      email: 'ben.sample@example.com',
      role: 'technician',
      techId: 'tech_crowder',
      name: 'Mr. Crowder',
      active: true,
    })
    assert.equal(renameOwnerTech(data), true)
    assert.equal(data.techs.find((tech) => tech.id === 'tech_crowder')?.name, 'Ben')
    assert.equal(data.googleAllowlist.find((entry) => entry.email === 'ben.sample@example.com')?.name, 'Ben')
    assert.equal(renameOwnerTech(data), false)

    const dir = mkdtempSync(path.join(tmpdir(), 'eas-rename-'))
    const file = path.join(dir, 'store.json')
    const stored = createSeed('2026-12-26')
    stored.techs.push({
      id: 'tech_crowder',
      name: 'Mr. Crowder',
      phone: '',
      commissionRate: 0.3,
      color: '#1B354B',
      active: true,
      payMode: 'percent',
      flatByItem: {},
      tipsEnabled: true,
      tipSplit: 'tech',
      tipTechShare: 1,
      areas: [],
    })
    writeFileSync(file, JSON.stringify(stored))
    const opened = await Store.open(file)
    const boot = await opened.bootstrap()
    assert.equal((boot.techs as { id: string; name: string }[]).find((tech) => tech.id === 'tech_crowder')?.name, 'Ben')

    const again = JSON.parse(readFileSync(file, 'utf8')) as StoreData
    const crowder = again.techs.find((tech) => tech.id === 'tech_crowder')!
    crowder.name = 'Benjamin'
    writeFileSync(file, JSON.stringify(again))
    const kept = await Store.open(file)
    const keptBoot = await kept.bootstrap()
    assert.equal((keptBoot.techs as { id: string; name: string }[]).find((tech) => tech.id === 'tech_crowder')?.name, 'Benjamin')
  })

  test('office can change a technician display name and cash uses it', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-tech-name-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const blocked = await j(`${base}/api/techs/tech_alicia`, {
        method: 'PATCH',
        headers: dispatcher,
        body: JSON.stringify({ name: 'Mr. Crowder' }),
      })
      assert.equal(blocked.status, 403)

      const renamed = await j(`${base}/api/techs/tech_alicia`, {
        method: 'PATCH',
        headers: office,
        body: JSON.stringify({ name: 'Mr. Crowder' }),
      })
      assert.equal(renamed.status, 200)
      assert.equal((renamed.body as { name: string }).name, 'Mr. Crowder')

      const signed = await j(`${base}/api/jobs/job_andre/sign`, {
        method: 'POST',
        headers: alicia,
        body: JSON.stringify({ signatureName: 'Andre', signatureDataUrl: signPng }),
      })
      assert.equal(signed.status, 200)
      const cash = await j(`${base}/api/jobs/job_andre/payments/cash`, {
        method: 'POST',
        headers: alicia,
        body: JSON.stringify({}),
      })
      assert.equal(cash.status, 200)
      assert.equal(cash.body.label, 'Paid — cash (held by Mr. Crowder)')

      const commission = await j(`${base}/api/techs/tech_marcus`, {
        method: 'PATCH',
        headers: office,
        body: JSON.stringify({ commissionPercent: 30 }),
      })
      assert.equal(commission.status, 200)
    } finally {
      await close()
    }
  })

  test('tech and office headers expose refresh, pull to refresh, and background refetch', () => {
    const ui = readFileSync(path.join(root, 'src/ui.tsx'), 'utf8')
    const data = readFileSync(path.join(root, 'src/data.tsx'), 'utf8')
    assert.match(ui, /data-testid="refresh-data"/)
    assert.match(ui, /function PullToRefresh/)
    assert.match(ui, /Release to refresh/)
    assert.equal((ui.match(/<RefreshButton \/>/g) ?? []).length, 2)
    assert.equal((ui.match(/<PullToRefresh \/>/g) ?? []).length, 2)
    assert.match(data, /visibilitychange/)
    assert.match(data, /60_000/)
    assert.match(data, /quiet: true/)
  })
})
