import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { payoutDateForWeek, settlementWeek } from '../shared/payout.ts'
import { weekRange } from '../shared/format.ts'
import { techStatement } from '../shared/selectors.ts'
import type { StoreData } from '../shared/types.ts'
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

describe('Monday tech payout', () => {
  test('a Monday through Sunday week pays out the following Monday, and the weekday is configurable', () => {
    assert.equal(payoutDateForWeek('2026-12-27'), '2026-12-28')
    assert.equal(payoutDateForWeek('2026-12-27', 'tuesday'), '2026-12-29')
    const sunday = settlementWeek('2026-12-27')
    assert.equal(sunday.start, '2026-12-21')
    assert.equal(sunday.end, '2026-12-27')
    assert.equal(sunday.payoutDate, '2026-12-28')
    const monday = settlementWeek('2026-12-28')
    assert.equal(monday.start, '2026-12-21')
    assert.equal(monday.end, '2026-12-27')
    assert.equal(monday.payoutDate, '2026-12-28')
    const seed = createSeed('2026-12-27')
    assert.equal(seed.settings.payoutWeekday, 'monday')
  })

  test('cash handed in is dated to the Monday payout, and Mister Brush stays a Sunday settlement', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-payout-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    const owner = { 'content-type': 'application/json', 'x-demo-role': 'owner' }
    const tech = { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_devin' }
    try {
      const sign = await fetch(`${base}/api/jobs/job_helen/sign`, {
        method: 'POST',
        headers: tech,
        body: JSON.stringify({
          signatureName: 'Helen Cho',
          signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        }),
      })
      assert.equal(sign.status, 200)
      const paid = await fetch(`${base}/api/jobs/job_helen/payments/cash`, {
        method: 'POST',
        headers: tech,
        body: JSON.stringify({ amount: 478, tip: 0 }),
      })
      assert.equal(paid.status, 200)
      const boot = await fetch(`${base}/api/bootstrap`, { headers: owner }).then((res) => res.json()) as { today: string; settings: { payoutWeekday: string } }
      const currentWeek = weekRange(boot.today)
      const week = { start: currentWeek.start, end: currentWeek.end, payoutDate: payoutDateForWeek(currentWeek.end, boot.settings.payoutWeekday) }
      const handoff = await fetch(`${base}/api/cash-handoffs`, {
        method: 'POST',
        headers: owner,
        body: JSON.stringify({ techId: 'tech_devin', amount: 100, weekStart: week.start }),
      })
      assert.equal(handoff.status, 200)
      const saved = await handoff.json() as { weekStart: string; weekEnd: string; payoutDate: string }
      assert.equal(saved.weekStart, week.start)
      assert.equal(saved.weekEnd, week.end)
      assert.equal(saved.payoutDate, week.payoutDate)
      assert.equal(saved.payoutDate, payoutDateForWeek(week.end, 'monday'))

      const after = await fetch(`${base}/api/bootstrap`, { headers: owner }).then((res) => res.json())
      const weekPay = techStatement(after as StoreData, 'tech_devin', week)
      assert.equal(weekPay?.cashHeld, 378)
      assert.equal(weekPay?.handedIn, 100)

      const marked = await fetch(`${base}/api/settlements`, {
        method: 'POST',
        headers: owner,
        body: JSON.stringify({ start: week.start, end: week.end }),
      })
      assert.equal(marked.status, 200)
      const settlement = await marked.json() as { note: string }
      assert.match(settlement.note, /Sunday settlement/)
      assert.equal(settlement.note.includes('Monday'), false)

      const techBoot = await fetch(`${base}/api/bootstrap`, { headers: tech }).then((res) => res.json()) as {
        techPay: { payoutDate: string; payoutWeekday: string; weekNet: number }[]
        settlements: unknown[]
      }
      assert.equal(techBoot.techPay[0]?.payoutWeekday, 'monday')
      assert.equal(techBoot.techPay[0]?.payoutDate, settlementWeek(boot.today, boot.settings.payoutWeekday).payoutDate)
      assert.equal((techBoot.settlements ?? []).length, 0)
      assert.equal(JSON.stringify(techBoot.settlements ?? []).includes('Mister Brush'), false)
    } finally {
      await close()
    }
  })
})
