import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { moneyMul, round2 } from '../shared/format.ts'
import { settlementWeek } from '../shared/payout.ts'
import { payoutBreakdown, payoutGrandTotal, techStatement } from '../shared/selectors.ts'
import type { Job, Payment, StoreData } from '../shared/types.ts'
import { createApp } from './app.ts'
import { createSeed } from './seed.ts'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const signPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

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

function assertSumsToNet(data: StoreData, techId: string, week?: { start: string; end: string; payoutDate?: string }) {
  const statement = techStatement(data, techId, week)
  const breakdown = payoutBreakdown(data, techId, week)
  assert.ok(statement && breakdown)
  assert.equal(breakdown.commission, statement.earned)
  assert.equal(breakdown.cardTips, statement.cardTips)
  assert.equal(breakdown.cashTips, statement.cashTips)
  assert.equal(breakdown.cashHeld, statement.cashHeld)
  assert.equal(breakdown.net, statement.net)
  assert.equal(breakdown.netFromParts, statement.net)
  assert.equal(round2(breakdown.commission + breakdown.cardTips - breakdown.cashHeld), statement.net)
  return breakdown
}

describe('payout breakdown', () => {
  test('each technician breakdown sums to the existing net, and the grand total matches', () => {
    const page = readFileSync(path.join(root, 'src/office.tsx'), 'utf8')
    assert.match(page, /data-testid="payout-grand-total"/)
    assert.match(page, /Collected services/)
    assert.match(page, /Refunds adjustment/)
    assert.match(page, /Card, tap, and Zelle tips \(added\)/)
    assert.match(page, /Cash tips \(shown, not added\)/)
    assert.match(page, /Cash held \(subtracted\)/)
    assert.match(page, /Net payout/)

    const seed = createSeed('2026-12-27')
    const week = settlementWeek(seed.anchorDate, seed.settings.payoutWeekday)
    const payWeek = { start: week.start, end: week.end, payoutDate: week.payoutDate }
    let summed = 0
    for (const tech of seed.techs.filter((entry) => entry.active)) {
      const breakdown = assertSumsToNet(seed, tech.id, payWeek)
      summed = round2(summed + breakdown.net)
    }
    assert.equal(payoutGrandTotal(seed, payWeek), summed)

    const card = ledgerSeed()
    card.jobs = [blankJob('job_card', 200)]
    card.payments = [paid('pay_card', 'job_card', 'card', 200, 20, { surcharge: 6, surchargePercent: 3 })]
    const cardBreak = assertSumsToNet(card, 'tech_devin')
    assert.equal(cardBreak.jobs, 1)
    assert.equal(cardBreak.collected, 200)
    assert.equal(cardBreak.commission, 60)
    assert.equal(cardBreak.cardTips, 20)
    assert.equal(cardBreak.refunds, 0)
    assert.equal(cardBreak.net, 80)

    const cash = ledgerSeed()
    cash.jobs = [blankJob('job_cash', 478)]
    cash.payments = [paid('pay_cash', 'job_cash', 'cash', 478, 15)]
    const cashBreak = assertSumsToNet(cash, 'tech_devin')
    assert.equal(cashBreak.cashTips, 15)
    assert.equal(cashBreak.cashHeld, 478)
    assert.equal(cashBreak.cardTips, 0)
    assert.equal(cashBreak.net, -334.6)

    const refund = ledgerSeed()
    refund.jobs = [blankJob('job_refund', 200)]
    refund.payments = [paid('pay_refund', 'job_refund', 'card', 200, 10, { surcharge: 6, refundedAmount: 50, surchargeRefunded: 1.5 })]
    const refundBreak = assertSumsToNet(refund, 'tech_devin')
    assert.equal(refundBreak.collected, 151.5)
    assert.equal(refundBreak.refunds, 48.5)
    assert.equal(refundBreak.commission, 45.45)
    assert.equal(refundBreak.net, 55.45)

    const brush = ledgerSeed()
    brush.jobs = [blankJob('job_brush', 219, 'mister_brush')]
    brush.payments = [paid('pay_brush', 'job_brush', 'card', 219, 0)]
    const brushBreak = assertSumsToNet(brush, 'tech_devin')
    assert.equal(brushBreak.partner, moneyMul(219, 0.5))
    assert.equal(brushBreak.commission, 32.85)
    assert.equal(brushBreak.net, 32.85)
  })

  test('dispatcher and technician still see no payout finance', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-payout-break-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const dispatcher = await fetch(`${base}/api/bootstrap`, { headers: { 'x-demo-role': 'dispatcher' } })
      assert.equal(dispatcher.status, 200)
      const dispatchText = await dispatcher.text()
      assert.equal(dispatchText.includes('cashHeld'), false)
      assert.equal(dispatchText.includes('"net"'), false)
      assert.equal(dispatchText.includes('commissionRate'), false)

      const tech = await fetch(`${base}/api/bootstrap`, { headers: { 'x-demo-role': 'technician', 'x-demo-tech': 'tech_marcus' } })
      assert.equal(tech.status, 200)
      const techBody = await tech.json() as { payouts: { techId: string }[]; techs: { id: string }[] }
      assert.equal(techBody.payouts.every((row) => row.techId === 'tech_marcus'), true)
      assert.equal(techBody.techs.every((row) => row.id === 'tech_marcus'), true)

      const owner = await fetch(`${base}/api/bootstrap`, { headers: { 'x-demo-role': 'owner' } })
      assert.equal(owner.status, 200)
      const ownerBody = await owner.json() as StoreData & { today: string }
      const week = settlementWeek(ownerBody.today, ownerBody.settings.payoutWeekday)
      const breakdown = payoutBreakdown(ownerBody, 'tech_marcus', { start: week.start, end: week.end, payoutDate: week.payoutDate })
      assert.ok(breakdown)
      assert.equal(breakdown.netFromParts, breakdown.net)
    } finally {
      await close()
    }
  })
})
