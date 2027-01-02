import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { jobPayCode } from '../shared/jobNumber.ts'
import { jobIdForTapReference, tapReference } from '../shared/tapPay.ts'
import { payLinkSms } from '../shared/payLinkMessage.ts'
import { zelleSteps } from '../shared/zelleMessage.ts'
import { createApp } from './app.ts'
import { createSeed } from './seed.ts'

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

async function j(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  const body = await res.json() as Record<string, unknown>
  return { status: res.status, body }
}

describe('short job numbers and editable prices', { concurrency: false }, () => {
  test('sample jobs get sequential numbers and customer references use them', () => {
    const data = createSeed('2026-12-26')
    const numbers = data.jobs.map((job) => job.jobNumber)
    assert.equal(numbers.every((value) => typeof value === 'number' && value >= 1001), true)
    assert.equal(new Set(numbers).size, numbers.length)
    assert.equal(Math.min(...numbers as number[]), 1001)
    const helen = data.jobs.find((job) => job.id === 'job_helen')!
    const code = jobPayCode(helen)
    assert.equal(code, `EAS-${helen.jobNumber}`)
    assert.equal(tapReference('job_helen'), 'EAS-helen')
    assert.equal(tapReference('job_helen', helen.jobNumber), code)
    assert.equal(jobIdForTapReference(data.jobs, String(helen.jobNumber)), 'job_helen')
    assert.equal(jobIdForTapReference(data.jobs, 'helen'), 'job_helen')
    assert.match(zelleSteps({ amount: 478, jobId: 'job_helen', jobNumber: helen.jobNumber }).join('\n'), new RegExp(`Memo: ${code}`))
    assert.match(payLinkSms({
      customerName: 'Helen Cho',
      amount: 478,
      url: 'https://demo.local/pay/abc',
      jobId: 'job_helen',
      jobNumber: helen.jobNumber,
    }), new RegExp(`put ${code} in the memo`))
  })

  test('a technician, the owner, and the office can change a line price and quantity', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-price-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    const roles: Record<string, string>[] = [
      { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_marcus' },
      { 'content-type': 'application/json', 'x-demo-role': 'owner' },
      { 'content-type': 'application/json', 'x-demo-role': 'office' },
    ]
    try {
      const boot = await j(`${base}/api/bootstrap`)
      const jordan = (boot.body.jobs as { id: string; jobNumber: number; lines: { id: string; name: string; price: number; quantity: number; description: string; catalogId: string | null }[] }[]).find((job) => job.id === 'job_jordan')
      assert.ok(jordan)
      assert.ok((jordan!.jobNumber ?? 0) >= 1001)
      let price = 310
      for (const headers of roles) {
        const current = await j(`${base}/api/bootstrap`)
        const job = (current.body.jobs as { id: string; lines: { id: string; name: string; price: number; quantity: number; description: string; catalogId: string | null }[] }[]).find((entry) => entry.id === 'job_jordan')!
        const saved = await j(`${base}/api/jobs/job_jordan/items`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            lines: job.lines.map((line, index) => index === 0 ? { ...line, price, quantity: 2, description: line.description ?? '' } : { ...line, quantity: line.quantity || 1, description: line.description ?? '' }),
          }),
        })
        assert.equal(saved.status, 200)
        assert.equal(saved.body.mode, 'estimate')
        const after = await j(`${base}/api/bootstrap`)
        const edited = (after.body.jobs as { id: string; lines: { price: number; quantity: number }[] }[]).find((entry) => entry.id === 'job_jordan')
        assert.equal(edited?.lines[0]?.price, price)
        assert.equal(edited?.lines[0]?.quantity, 2)
        price += 5
      }
      const tooSmall = await j(`${base}/api/jobs/job_jordan/items`, {
        method: 'POST',
        headers: roles[2],
        body: JSON.stringify({ lines: [{ ...jordan!.lines[0], price: 0.5, quantity: 1 }] }),
      })
      assert.equal(tooSmall.status, 400)
      assert.match(String(tooSmall.body.error), /\$1/)
      const activity = await j(`${base}/api/bootstrap`)
      assert.equal((activity.body.activity as { jobId: string; text: string }[]).some((entry) => entry.jobId === 'job_jordan' && /changed estimate items/.test(entry.text)), true)
      assert.equal((activity.body.crmOutbox as { jobId: string; kind: string }[]).some((entry) => entry.jobId === 'job_jordan' && entry.kind === 'note_added'), true)
    } finally {
      await close()
    }
  })

  test('a signed price change needs a change order before payment, and the pay page uses the short code', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-price-signed-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const boot = await j(`${base}/api/bootstrap`)
      const helen = (boot.body.jobs as { id: string; jobNumber: number; lines: { id: string; name: string; price: number; quantity: number; description: string; catalogId: string | null }[] }[]).find((job) => job.id === 'job_helen')
      assert.ok(helen)
      const code = `EAS-${helen!.jobNumber}`
      await j(`${base}/api/jobs/job_helen/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signatureName: 'Helen Cho', signatureDataUrl: signPng }),
      })
      const saved = await j(`${base}/api/jobs/job_helen/items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_devin' },
        body: JSON.stringify({
          lines: helen!.lines.map((line, index) => index === 0 ? { ...line, price: 300, quantity: line.quantity || 1, description: line.description ?? '' } : { ...line, quantity: line.quantity || 1, description: line.description ?? '' }),
        }),
      })
      assert.equal(saved.status, 200)
      assert.equal(saved.body.mode, 'change_order')
      const blocked = await j(`${base}/api/jobs/job_helen/payments/cash`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_devin' },
        body: JSON.stringify({}),
      })
      assert.equal(blocked.status, 400)
      assert.match(String(blocked.body.error), /change order/)
      const sent = await j(`${base}/api/jobs/job_helen/pay-link/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      assert.equal(sent.status, 400)
      const order = saved.body.changeOrder as { token: string }
      const signed = await j(`${base}/api/change-orders/${order.token}/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signatureName: 'Helen Cho', signatureDataUrl: signPng }),
      })
      assert.equal(signed.status, 200)
      const link = await j(`${base}/api/jobs/job_helen/pay-link/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      assert.equal(link.status, 200)
      const token = String((link.body.link as { token: string }).token)
      const view = await j(`${base}/api/pay/${token}`)
      assert.equal(view.body.jobCode, code)
      assert.equal((view.body.zelle as { memo: string }).memo, code)
      assert.equal(view.body.changeOrderPending, false)
    } finally {
      await close()
    }
  })
})
