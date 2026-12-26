import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { createApp } from './app.ts'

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

describe('customer pay page and tech payment actions', { concurrency: false }, () => {
  test('unsigned jobs cannot send a pay link or take Zelle, and a signed pay page stays on this site', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-pay-ux-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const unsignedSend = await j(`${base}/api/jobs/job_helen/pay-link/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      assert.equal(unsignedSend.status, 400)
      assert.match(String(unsignedSend.body.error), /sign the estimate first/)
      const unsignedZelle = await j(`${base}/api/jobs/job_helen/payments/zelle-received`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'technician' },
        body: JSON.stringify({ amount: 478 }),
      })
      assert.equal(unsignedZelle.status, 403)
      const unsignedOffice = await j(`${base}/api/jobs/job_helen/payments/zelle-received`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'office' },
        body: JSON.stringify({ amount: 478 }),
      })
      assert.equal(unsignedOffice.status, 400)
      assert.match(String(unsignedOffice.body.error), /sign the estimate first/)

      await j(`${base}/api/jobs/job_helen/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signatureName: 'Helen Cho', signatureDataUrl: signPng }),
      })
      const sent = await j(`${base}/api/jobs/job_helen/pay-link/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      assert.equal(sent.status, 200)
      assert.equal(sent.body.texted, false)
      assert.match(String(sent.body.url), /\/pay\//)
      assert.equal(String(sent.body.url).includes('zelle'), false)
      const token = String((sent.body.link as { token: string }).token)
      const view = await j(`${base}/api/pay/${token}`)
      assert.equal(view.status, 200)
      assert.equal((view.body.zelle as { name: string }).name, 'CROWDER AIR SOLUTIONS LLC')
      assert.equal((view.body.zelle as { tag: string }).tag, 'expressairsolutions')
      assert.equal((view.body.zelle as { memo: string }).memo, 'EAS-helen')
      assert.equal(view.body.jobCode, 'EAS-helen')
      assert.equal(JSON.stringify(view.body).includes('zellepay.com'), false)
      assert.equal(JSON.stringify(view.body).includes('enroll.zellepay'), false)

      const techConfirm = await j(`${base}/api/jobs/job_helen/payments/zelle-received`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'technician' },
        body: JSON.stringify({ amount: 478 }),
      })
      assert.equal(techConfirm.status, 403)
      const pending = await j(`${base}/api/jobs/job_helen/payments/zelle`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'technician' },
        body: JSON.stringify({ amount: 478 }),
      })
      assert.equal(pending.status, 200)
      assert.equal((pending.body.payment as { status: string }).status, 'pending')
      assert.equal((pending.body.money as { state: string }).state, 'pending')
      const earlyInvoice = await j(`${base}/api/pay/${token}/invoice`)
      assert.equal(earlyInvoice.status, 404)
      const paymentId = String((pending.body.payment as { id: string }).id)
      const officeConfirm = await j(`${base}/api/payments/${paymentId}/resolve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'office' },
        body: JSON.stringify({ action: 'confirm' }),
      })
      assert.equal(officeConfirm.status, 200)
      assert.equal((officeConfirm.body.payment as { surcharge: number; status: string }).surcharge, 0)
      assert.equal((officeConfirm.body.payment as { status: string }).status, 'succeeded')
      assert.equal((officeConfirm.body.money as { state: string }).state, 'paid')
      const invoice = await j(`${base}/api/pay/${token}/invoice`)
      assert.equal(invoice.status, 200)
      assert.equal(invoice.body.surcharge, 0)
    } finally {
      await close()
    }
  })
})
