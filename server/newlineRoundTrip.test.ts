import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { stripeLineDescription } from '../shared/lineText.ts'
import { createApp } from './app.ts'
import { estimateCreatePayload } from './estimatesApi.ts'
import { pdfPlainText } from './estimatePdf.ts'
import { snapshotNote } from './pilotCrm.ts'
import { createStripeTestCheckout } from './stripeCheckout.ts'
import type { StoreData } from '../shared/types.ts'

const note = 'Protect the floors.\nBrush each line.\nReset the vents.'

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

describe('description newlines', () => {
  test('a saved line description and job note keep their newlines', async () => {
    const previousSample = process.env.SAMPLE_DATA
    process.env.SAMPLE_DATA = 'on'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-newlines-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    const office = { 'content-type': 'application/json', 'x-demo-role': 'office' }
    try {
      const boot = await fetch(`${base}/api/bootstrap`, { headers: office }).then((res) => res.json()) as StoreData
      const job = boot.jobs.find((entry) => entry.id === 'job_jordan')
      assert.ok(job)
      const saved = await fetch(`${base}/api/jobs/job_jordan/items`, {
        method: 'POST',
        headers: office,
        body: JSON.stringify({
          lines: job!.lines.map((line, index) => index === 0 ? { ...line, description: note } : line),
        }),
      })
      assert.equal(saved.status, 200)
      const notes = await fetch(`${base}/api/jobs/job_jordan`, {
        method: 'PATCH',
        headers: office,
        body: JSON.stringify({ customerNotes: 'Gate code 12.\nDog in the yard.', officeNotes: 'Call first.\nUse the side door.' }),
      })
      assert.equal(notes.status, 200)

      const again = await fetch(`${base}/api/bootstrap`, { headers: office }).then((res) => res.json()) as StoreData
      const jordan = again.jobs.find((entry) => entry.id === 'job_jordan')
      assert.equal(jordan?.lines[0]?.description, note)
      assert.equal(jordan?.customerNotes, 'Gate code 12.\nDog in the yard.')
      assert.equal(jordan?.officeNotes, 'Call first.\nUse the side door.')

      const customer = again.customers.find((entry) => entry.id === jordan!.customerId)
      assert.ok(customer)
      const payload = estimateCreatePayload(again, jordan!, customer!)
      assert.equal(payload.line_items[0]?.explanation, note)

      const preview = await fetch(`${base}/api/jobs/job_jordan/document?kind=estimate`, { headers: office }).then((res) => res.json()) as { pdfBase64: string; document: { lines: { description: string }[] } }
      assert.equal(preview.document.lines[0]?.description, note)
      const pdf = pdfPlainText(Buffer.from(preview.pdfBase64, 'base64'))
      assert.match(pdf, /Protect the floors/)
      assert.match(pdf, /Brush each line/)
      assert.match(pdf, /Reset the vents/)
      assert.equal(pdf.includes('Protect the floors. Brush each line.'), false)

      const invoice = await fetch(`${base}/api/jobs/job_jordan/document?kind=invoice`, { headers: office }).then((res) => res.json()) as { document: { lines: { description: string }[] } }
      assert.equal(invoice.document.lines[0]?.description, note)

      const crm = snapshotNote(again, jordan!)
      assert.match(crm, /Protect the floors\.\nBrush each line\.\nReset the vents\./)
      assert.equal(stripeLineDescription(note), 'Protect the floors. · Brush each line. · Reset the vents.')
    } finally {
      await close()
      if (previousSample == null) delete process.env.SAMPLE_DATA
      else process.env.SAMPLE_DATA = previousSample
    }
  })

  test('Stripe Checkout receives the description with newlines joined', async () => {
    let raw = ''
    const started = await createStripeTestCheckout({
      secret: ['sk', 'test', 'newline'].join('_'),
      token: 'demo-newline',
      jobId: 'job_jordan',
      jobCode: 'EAS-1002',
      lines: [{ name: 'Air duct cleaning', amountCents: 34900, description: stripeLineDescription(note) }],
      successUrl: 'https://pay.example.test/ok',
      cancelUrl: 'https://pay.example.test/cancel',
    }, async (url, init) => {
      if (String(url) === 'https://api.stripe.com/v1/customers') {
        return new Response(JSON.stringify({ id: 'cus_test_newline', livemode: false }), { status: 200 })
      }
      raw = String(init?.body ?? '')
      return new Response(JSON.stringify({ id: 'cs_test_newline', url: 'https://checkout.stripe.com/c/pay/cs_test_newline', livemode: false }), { status: 200 })
    })
    assert.equal(started.ok, true)
    const fields = new URLSearchParams(raw)
    assert.equal(fields.get('line_items[0][price_data][product_data][description]'), 'Protect the floors. · Brush each line. · Reset the vents.')
    assert.equal(fields.get('line_items[0][price_data][product_data][description]')?.includes('\n'), false)
  })
})
