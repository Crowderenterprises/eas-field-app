import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { documentName } from './pilotPdf.ts'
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

function post(url: string, body: unknown, role?: string) {
  return j(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(role ? { 'x-demo-role': role, 'x-demo-tech': 'tech_devin' } : {}) }, body: JSON.stringify(body) })
}

async function officeConfirmZelle(base: string, jobId: string, amount: number) {
  const pending = await post(`${base}/api/jobs/${jobId}/payments/zelle`, { amount })
  if (pending.status !== 200) return pending
  const paymentId = String((pending.body.payment as { id: string }).id)
  return post(`${base}/api/payments/${paymentId}/resolve`, { action: 'confirm' }, 'owner')
}

describe('estimate edits and change orders', { concurrency: false }, () => {
  test('unsigned edits change the estimate, and signed changes need a change order', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-co-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const boot = await j(`${base}/api/bootstrap`)
      const jordan = (boot.body.jobs as { id: string; lines: { id: string; name: string; price: number; quantity: number; description: string; catalogId: string | null }[] }[]).find((job) => job.id === 'job_jordan')
      assert.ok(jordan)
      const edited = await post(`${base}/api/jobs/job_jordan/items`, {
        lines: [
          { ...jordan!.lines[0], price: 329, quantity: 1, description: 'Sample discount before signing' },
          { id: 'line_custom', catalogId: null, name: 'Vent seal', description: 'Custom seal', quantity: 1, price: 25 },
        ],
      })
      assert.equal(edited.status, 200)
      assert.equal(edited.body.mode, 'estimate')
      const afterEdit = await j(`${base}/api/bootstrap`)
      const jordanAfter = (afterEdit.body.jobs as { id: string; lines: { price: number }[] }[]).find((job) => job.id === 'job_jordan')
      assert.equal(jordanAfter?.lines.length, 2)
      assert.equal(jordanAfter?.lines[0].price, 329)

      await post(`${base}/api/jobs/job_helen/sign`, { signatureName: 'Helen Cho', signatureDataUrl: signPng })
      const helenBoot = await j(`${base}/api/bootstrap`)
      const helen = (helenBoot.body.jobs as { id: string; lines: { id: string; name: string; price: number; quantity: number; description: string; catalogId: string | null }[] }[]).find((job) => job.id === 'job_helen')
      assert.ok(helen)
      const unchanged = await post(`${base}/api/jobs/job_helen/items`, { lines: helen!.lines })
      assert.equal(unchanged.status, 400)
      assert.match(String(unchanged.body.error), /Change at least one item/)
      const afterUnchanged = await j(`${base}/api/bootstrap`)
      assert.equal(((afterUnchanged.body.changeOrders as { jobId: string }[] | undefined) ?? []).some((order) => order.jobId === 'job_helen'), false)
      const blocked = await post(`${base}/api/jobs/job_helen/lines`, { lines: [{ id: helen!.lines[0].id, price: 300, quantity: 1 }] })
      assert.equal(blocked.status, 400)
      assert.match(String(blocked.body.error), /change order/)

      const saved = await post(`${base}/api/jobs/job_helen/items`, {
        lines: [
          ...helen!.lines,
          { id: 'line_uv', catalogId: 'cat_uv', name: 'UV light', description: 'Supply and install a UV light at the indoor coil. Coil access is confirmed, the light is mounted and powered, and the customer is shown the install.', quantity: 1, price: 249 },
        ],
      })
      assert.equal(saved.status, 200)
      assert.equal(saved.body.mode, 'change_order')
      const order = saved.body.changeOrder as { id: string; number: number; token: string; newTotal: number; added: { name: string }[]; status: string; history: { detail: string }[] }
      assert.equal(order.number, 1)
      assert.equal(order.status, 'pending')
      assert.equal(order.newTotal, 727)
      assert.equal(order.added[0]?.name, 'UV light')
      assert.ok(order.history.length >= 1)

      const stillOriginal = await j(`${base}/api/bootstrap`)
      const helenPending = (stillOriginal.body.jobs as { id: string; lines: { name: string }[] }[]).find((job) => job.id === 'job_helen')
      assert.equal(helenPending?.lines.some((line) => line.name === 'UV light'), false)

      const techConfirm = await post(`${base}/api/jobs/job_helen/payments/zelle-received`, { amount: 478 }, 'technician')
      assert.equal(techConfirm.status, 403)
      const payOriginal = await officeConfirmZelle(base, 'job_helen', 478)
      assert.equal(payOriginal.status, 400)
      assert.match(String(payOriginal.body.error), /change order/)

      const over = await post(`${base}/api/jobs/job_helen/payments/zelle`, { amount: 249 })
      assert.equal(over.status, 400)

      const publicView = await j(`${base}/api/change-orders/${order.token}`)
      assert.equal(publicView.status, 200)
      assert.equal(publicView.body.newTotal, 727)
      const signed = await post(`${base}/api/change-orders/${order.token}/sign`, { signatureName: 'Helen Cho', signatureDataUrl: signPng })
      assert.equal(signed.status, 200)
      assert.equal(signed.body.status, 'signed')

      const reopened = await j(`${base}/api/bootstrap`)
      const helenOpen = (reopened.body.jobs as { id: string; status: string; lines: { name: string }[] }[]).find((job) => job.id === 'job_helen')
      assert.equal(helenOpen?.lines.some((line) => line.name === 'UV light'), true)
      assert.equal(helenOpen?.status, 'started')

      const supplemental = await officeConfirmZelle(base, 'job_helen', 727)
      assert.equal(supplemental.status, 200)
      assert.equal((supplemental.body.money as { state: string }).state, 'paid')
      const paidBoot = await j(`${base}/api/bootstrap`)
      const invoiceId = (paidBoot.body.invoices as { id: string; jobId: string }[]).filter((row) => row.jobId === 'job_helen').at(-1)?.id
      assert.ok(invoiceId)
      const invoice = await j(`${base}/api/invoices/${invoiceId}`)
      assert.equal(invoice.status, 200)
      assert.ok(Array.isArray(invoice.body.originalLines))
      assert.equal((invoice.body.changeOrders as { number: number }[])[0]?.number, 1)
      assert.ok((invoice.body.paymentsReceived as unknown[]).length >= 1)
      assert.match(String(invoice.body.jobCode ?? invoice.body.number), /^EAS-\d+$/)
      assert.equal(documentName('Estimate', 'Helen Cho', 'helen', '_CO1'), 'Estimate_Helen_Cho_helen_CO1.pdf')
    } finally {
      await close()
    }
  })
})
