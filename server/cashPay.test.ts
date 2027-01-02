import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import { cashReceivedMessage } from '../shared/cashMessage.ts'
import { moneyMul } from '../shared/format.ts'
import { payLinkSms } from '../shared/payLinkMessage.ts'
import { techStatement } from '../shared/selectors.ts'
import type { Job, Payment, StoreData } from '../shared/types.ts'
import { createApp } from './app.ts'
import { createSeed } from './seed.ts'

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

const owner = { 'content-type': 'application/json', 'x-demo-role': 'owner' }
const office = { 'content-type': 'application/json', 'x-demo-role': 'office' }
const dispatcher = { 'content-type': 'application/json', 'x-demo-role': 'dispatcher' }
const devin = { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_devin' }
const marcus = { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_marcus' }
const signPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function blankJob(id: string, price: number, source: Job['source'] = 'direct'): Job {
  return {
    id,
    customerId: 'cust_helen',
    techId: 'tech_devin',
    date: '2026-12-16',
    start: '09:00',
    end: '11:00',
    status: 'completed',
    source,
    lines: [{ id: `${id}_line`, catalogId: null, name: 'Service', description: '', quantity: 1, unit: 'job', price, standardPrice: price, changedFromStandard: false, checklist: [], partsMaterials: false }],
    customerNotes: '',
    officeNotes: '',
    createdAt: '2026-12-16T12:00:00.000Z',
    paySignName: 'Helen Cho',
    paySignDataUrl: signPng,
    paySignedAt: '2026-12-16T12:00:00.000Z',
    paySignIp: '',
    signedTotal: price,
    originalLines: [],
    recordedByName: 'Sample office',
    recordedByUserId: null,
    updatedAt: '2026-12-16T12:00:00.000Z',
    payTerms: {
      mode: 'percent',
      commissionRate: 0.3,
      flatByItem: {},
      tipsEnabled: true,
      tipSplit: 'tech',
      tipTechShare: 1,
      effectiveDate: '2026-12-16',
    },
    onMyWaySentAt: null,
    onMyWayTexted: false,
    arrivedAt: '2026-12-16T13:00:00.000Z',
    estimateSignToken: '',
    estimateSignUrl: '',
    estimateRemoteId: '',
    estimateRemoteNumber: '',
    estimateRemoteStatus: '',
  }
}

function paid(id: string, jobId: string, method: Payment['method'], amount: number, tip: number, extra: Partial<Payment> = {}): Payment {
  return {
    id,
    jobId,
    method,
    status: 'succeeded',
    amount,
    tip,
    surcharge: 0,
    surchargePercent: 0,
    reference: id,
    brand: '',
    last4: '',
    createdAt: '2026-12-16T15:00:00.000Z',
    confirmedAt: '2026-12-16T15:00:00.000Z',
    recordedByName: 'Devin Brooks',
    recordedByUserId: null,
    ...extra,
  }
}

function ledgerSeed(): StoreData {
  const data = createSeed('2026-12-16')
  data.jobs = []
  data.payments = []
  data.payouts = []
  data.cashHandoffs = []
  const devinTech = data.techs.find((tech) => tech.id === 'tech_devin')!
  devinTech.commissionRate = 0.3
  return data
}

describe('cash payments and the 30% settlement', () => {
  test('worked examples keep exact cents at 30%', () => {
    const card = ledgerSeed()
    card.jobs = [blankJob('job_card', 200)]
    card.payments = [paid('pay_card', 'job_card', 'card', 200, 20, { surcharge: 6, surchargePercent: 3 })]
    const cardPay = techStatement(card, 'tech_devin')!
    assert.equal(cardPay.lines[0]?.commissionBase, 200)
    assert.equal(cardPay.earned, 60)
    assert.equal(cardPay.cardTips, 20)
    assert.equal(cardPay.cashHeld, 0)
    assert.equal(cardPay.net, 80)
    assert.equal(moneyMul(200, 0.3), 60)

    const tap = ledgerSeed()
    tap.jobs = [blankJob('job_tap', 349)]
    tap.payments = [paid('pay_tap', 'job_tap', 'tap_to_pay', 349, 20)]
    const tapPay = techStatement(tap, 'tech_devin')!
    assert.equal(tapPay.earned, 104.7)
    assert.equal(tapPay.cardTips, 20)
    assert.equal(tapPay.net, 124.7)

    const zelle = ledgerSeed()
    zelle.jobs = [blankJob('job_zelle', 129)]
    zelle.payments = [paid('pay_zelle', 'job_zelle', 'zelle', 129, 0)]
    const zellePay = techStatement(zelle, 'tech_devin')!
    assert.equal(zellePay.earned, 38.7)
    assert.equal(zellePay.net, 38.7)

    const cash = ledgerSeed()
    cash.jobs = [blankJob('job_cash', 478)]
    cash.payments = [paid('pay_cash', 'job_cash', 'cash', 478, 15)]
    const cashPay = techStatement(cash, 'tech_devin')!
    assert.equal(cashPay.earned, 143.4)
    assert.equal(cashPay.cashHeld, 478)
    assert.equal(cashPay.cashTips, 15)
    assert.equal(cashPay.cardTips, 0)
    assert.equal(cashPay.net, -334.6)

    cash.cashHandoffs = [{
      id: 'hand_1',
      techId: 'tech_devin',
      amount: 200,
      note: 'Partial hand-in',
      createdAt: '2026-12-16T18:00:00.000Z',
      recordedByName: 'Mr. Crowder',
      recordedByUserId: null,
    }]
    const partial = techStatement(cash, 'tech_devin')!
    assert.equal(partial.cashHeld, 278)
    assert.equal(partial.handedIn, 200)
    assert.equal(partial.cashTips, 15)
    assert.equal(partial.net, -134.6)

    const tips = ledgerSeed()
    tips.jobs = [blankJob('job_card_tip', 100), blankJob('job_cash_tip', 100)]
    tips.payments = [
      paid('pay_card_tip', 'job_card_tip', 'card', 100, 10),
      paid('pay_cash_tip', 'job_cash_tip', 'cash', 100, 8),
    ]
    const tipPay = techStatement(tips, 'tech_devin')!
    assert.equal(tipPay.earned, 60)
    assert.equal(tipPay.cardTips, 10)
    assert.equal(tipPay.cashTips, 8)
    assert.equal(tipPay.cashHeld, 100)
    assert.equal(tipPay.net, -30)

    const refund = ledgerSeed()
    refund.jobs = [blankJob('job_refund', 200)]
    refund.payments = [paid('pay_refund', 'job_refund', 'card', 200, 10, { surcharge: 6, refundedAmount: 50, surchargeRefunded: 1.5 })]
    const refundPay = techStatement(refund, 'tech_devin')!
    assert.equal(refundPay.lines[0]?.commissionBase, 151.5)
    assert.equal(refundPay.earned, 45.45)
    assert.equal(refundPay.cardTips, 10)
    assert.equal(refundPay.net, 55.45)

    const changed = ledgerSeed()
    const changeJob = blankJob('job_change', 250)
    changeJob.lines = [
      { id: 'job_change_a', catalogId: null, name: 'Original', description: '', quantity: 1, unit: 'job', price: 200, standardPrice: 200, changedFromStandard: false, checklist: [], partsMaterials: false },
      { id: 'job_change_b', catalogId: null, name: 'Added', description: '', quantity: 1, unit: 'job', price: 50, standardPrice: 50, changedFromStandard: true, checklist: [], partsMaterials: false },
    ]
    changed.jobs = [changeJob]
    changed.payments = [paid('pay_change', 'job_change', 'cash', 250, 0)]
    const changePay = techStatement(changed, 'tech_devin')!
    assert.equal(changePay.lines[0]?.jobTotal, 250)
    assert.equal(changePay.earned, 75)
    assert.equal(changePay.cashHeld, 250)
    assert.equal(changePay.net, -175)

    const brush = ledgerSeed()
    brush.jobs = [blankJob('job_brush', 219, 'mister_brush')]
    brush.payments = [paid('pay_brush', 'job_brush', 'card', 219, 0)]
    const brushPay = techStatement(brush, 'tech_devin')!
    const partner = moneyMul(219, 0.5)
    assert.equal(partner, 109.5)
    assert.equal(brushPay.lines[0]?.partner, 109.5)
    assert.equal(brushPay.earned, moneyMul(109.5, 0.3))
    assert.equal(brushPay.earned, 32.85)
  })

  test('cash receipt wording matches the business text', () => {
    assert.equal(
      cashReceivedMessage({ customerName: 'Helen Cho', amount: 478 }),
      "Hi Helen, we received your cash payment of $478.00 for today's service. Thank you for choosing Express Air Solutions! Questions? Call (470) 470-4078.",
    )
    const sms = payLinkSms({
      customerName: 'Helen Cho',
      amount: 478,
      url: 'https://example.test/pay/abc',
      jobId: 'job_helen',
      zelleTag: 'expressairsolutions',
      zelleName: 'CROWDER AIR SOLUTIONS LLC',
    })
    assert.equal(/cash/i.test(sms), false)
    const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src')
    const payPage = readFileSync(path.join(root, 'flows.tsx'), 'utf8')
    const page = payPage.slice(payPage.indexOf('export function PayPage'), payPage.indexOf('export function ZelleQrPage'))
    assert.equal(/cash/i.test(page), false)
  })

  test('cash stays locked until the estimate is signed, then marks the job paid and held', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-cash-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const unsigned = await j(`${base}/api/jobs/job_helen/payments/cash`, {
        method: 'POST',
        headers: devin,
        body: JSON.stringify({ amount: 478, tip: 10 }),
      })
      assert.equal(unsigned.status, 400)
      assert.match(String(unsigned.body.error), /sign the estimate first/)

      const signed = await j(`${base}/api/jobs/job_helen/sign`, {
        method: 'POST',
        headers: devin,
        body: JSON.stringify({ signatureName: 'Helen Cho', signatureDataUrl: signPng }),
      })
      assert.equal(signed.status, 200)

      const otherTech = await j(`${base}/api/jobs/job_helen/payments/cash`, {
        method: 'POST',
        headers: marcus,
        body: JSON.stringify({ amount: 478 }),
      })
      assert.equal(otherTech.status, 403)

      const paidCash = await j(`${base}/api/jobs/job_helen/payments/cash`, {
        method: 'POST',
        headers: devin,
        body: JSON.stringify({ tip: 12 }),
      })
      assert.equal(paidCash.status, 200)
      assert.equal((paidCash.body.payment as { method: string; amount: number; tip: number; surcharge: number }).method, 'cash')
      assert.equal((paidCash.body.payment as { amount: number }).amount, 478)
      assert.equal((paidCash.body.payment as { tip: number }).tip, 12)
      assert.equal((paidCash.body.payment as { surcharge: number }).surcharge, 0)
      assert.equal(paidCash.body.label, 'Paid — cash (held by Devin)')

      const boot = await j(`${base}/api/bootstrap`, { headers: office })
      const helen = (boot.body.jobs as { id: string }[]).find((job) => job.id === 'job_helen')
      assert.ok(helen)
      const invoice = (boot.body.invoices as { jobId: string; method: string }[]).find((row) => row.jobId === 'job_helen')
      assert.equal(invoice?.method, 'cash')

      const dispatchBoot = await j(`${base}/api/bootstrap`, { headers: dispatcher })
      const dispatchHelen = (dispatchBoot.body.jobs as { id: string; payLabel?: string }[]).find((job) => job.id === 'job_helen')
      assert.equal(dispatchHelen?.payLabel, 'Paid')
      assert.equal(dispatchBoot.text.includes('cashHeld'), false)
      assert.equal(dispatchBoot.text.includes('held by'), false)
      const denied = await j(`${base}/api/jobs/job_helen/payments/cash`, { method: 'POST', headers: dispatcher, body: '{}' })
      assert.equal(denied.status, 403)
      const handoffDenied = await j(`${base}/api/cash-handoffs`, { method: 'POST', headers: dispatcher, body: JSON.stringify({ techId: 'tech_devin', amount: 10 }) })
      assert.equal(handoffDenied.status, 403)
      const officeHandoff = await j(`${base}/api/cash-handoffs`, { method: 'POST', headers: office, body: JSON.stringify({ techId: 'tech_devin', amount: 10 }) })
      assert.equal(officeHandoff.status, 403)

      const before = await j(`${base}/api/bootstrap`, { headers: owner })
      const statement = techStatement(before.body as unknown as StoreData, 'tech_devin')!
      assert.equal(statement.cashHeld, 478)
      assert.equal(statement.cashTips, 12)
      const handoff = await j(`${base}/api/cash-handoffs`, {
        method: 'POST',
        headers: owner,
        body: JSON.stringify({ techId: 'tech_devin', amount: 100 }),
      })
      assert.equal(handoff.status, 200)
      const after = await j(`${base}/api/bootstrap`, { headers: owner })
      const settled = techStatement(after.body as unknown as StoreData, 'tech_devin')!
      assert.equal(settled.cashHeld, 378)
      assert.equal(settled.handedIn, 100)

      const techBoot = await j(`${base}/api/bootstrap`, { headers: devin })
      const own = (techBoot.body.techPay as { techId: string; cashHeld: number; net: number }[])[0]
      assert.equal(own.techId, 'tech_devin')
      assert.equal(own.cashHeld, 378)
      assert.equal(JSON.stringify(techBoot.body.techPay).includes('tech_marcus'), false)
    } finally {
      await close()
    }
  })

  test('a new office-config technician defaults to 30%', async () => {
    const previous = process.env.OFFICE_CONFIG
    process.env.OFFICE_CONFIG = JSON.stringify({
      techs: [{ id: 'tech_new', name: 'New Tech', commissionRate: undefined }],
    })
    try {
      const { applyOfficeConfig } = await import('./officeConfig.ts')
      const data = createSeed('2026-12-16')
      applyOfficeConfig(data)
      assert.equal(data.techs.find((tech) => tech.id === 'tech_new')?.commissionRate, 0.3)
    } finally {
      if (previous == null) delete process.env.OFFICE_CONFIG
      else process.env.OFFICE_CONFIG = previous
    }
  })
})

