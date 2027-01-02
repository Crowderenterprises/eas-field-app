import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import * as ReactTest from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import type { ChangeOrder, Invoice, StoreData } from '../shared/types.ts'
import { pdfPlainText } from './estimatePdf.ts'
import { buildJobDocument, sendDocument } from './highlevelSend.ts'
import { createSeed } from './seed.ts'
import { Store } from './store.ts'

(globalThis as unknown as { React: typeof ReactTest }).React = ReactTest
import { createRequire } from 'node:module'
const InvoiceSignatures = createRequire(import.meta.url)('../src/invoiceSignatures.tsx').InvoiceSignatures as import('react').ComponentType<{ name: string; image?: string; signedAt: string | null; changeOrders?: import('../shared/signature.ts').InvoiceChangeSignature[] }>
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const signedAt = '2026-12-28T23:14:22.390Z'

function fixture() {
  const data = createSeed('2026-12-28')
  const job = data.jobs.find((entry) => entry.id === 'job_ivy')!
  job.paySignName = ''
  job.paySignDataUrl = ''
  job.paySignedAt = null
  job.remoteSignedAt = null
  job.estimateSignToken = ''
  job.estimateRemoteStatus = ''
  data.estimates = data.estimates.filter((entry) => entry.jobId !== job.id)
  data.changeOrders = (data.changeOrders ?? []).filter((entry) => entry.jobId !== job.id)
  data.photos = data.photos.filter((entry) => entry.jobId !== job.id)
  return { data, job, customer: data.customers.find((entry) => entry.id === job.customerId)! }
}

async function images(pdf: Buffer) {
  const doc = await PDFDocument.load(pdf)
  return doc.context.enumerateIndirectObjects().filter(([, object]) => object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')).length
}

const remoteEnv = { EAS_ESTIMATES_API_KEY: 'test-estimates-key', EAS_ESTIMATES_URL: 'https://estimates.example.test' }

async function render(data: StoreData, fetchImpl?: typeof fetch) {
  const job = data.jobs.find((entry) => entry.id === 'job_ivy')!
  const built = await buildJobDocument(data, job, 'invoice', undefined, undefined, fetchImpl ? { env: remoteEnv, fetchImpl } : { localOnly: true })
  const doc = built.document as typeof built.document & { signatureDataUrl?: string; changeOrderSignatures?: { number: number; name: string; signedAt: string | null; signatureDataUrl: string }[] }
  const html = renderToStaticMarkup(createElement(InvoiceSignatures, { name: doc.signatureName, image: doc.signatureDataUrl, signedAt: doc.signedAt, changeOrders: doc.changeOrderSignatures }))
  return { ...built, doc, html, text: pdfPlainText(built.pdf), images: await images(built.pdf) }
}

function change(jobId: string, number: number, status: 'signed' | 'pending', name: string): ChangeOrder {
  return { id: 'co-' + number, jobId, number, status, previousLines: [], lines: [], added: [], removed: [], changed: [], previousTotal: 0, newTotal: 0, token: 'change-' + number, signatureName: status === 'signed' ? name : '', signatureDataUrl: status === 'signed' ? png : '', signedAt: status === 'signed' ? signedAt : null, createdAt: signedAt, createdByName: '', createdByUserId: '', history: [] }
}

async function withStore(run: (store: Store) => Promise<void>) {
  const previous = { SAMPLE_DATA: process.env.SAMPLE_DATA, EAS_ESTIMATES_API_KEY: process.env.EAS_ESTIMATES_API_KEY, EAS_ESTIMATES_URL: process.env.EAS_ESTIMATES_URL }
  process.env.SAMPLE_DATA = 'on'
  delete process.env.EAS_ESTIMATES_API_KEY
  const { data, job } = fixture()
  const invoice: Invoice = { id: 'inv-signature-test', jobId: job.id, paymentId: 'pay-test', number: 'EAS-TEST', customerName: 'Ivy Chen', lines: [], balance: 2, surcharge: 0, surchargePercent: 0, tip: 0, total: 2, method: 'cash', last4: '', signatureName: '', signatureDataUrl: '', signedAt: null, delivery: 'suppressed', preview: '', createdAt: signedAt, recordedByName: '', actorStamp: '', } as unknown as Invoice
  data.invoices = [invoice]
  const dir = mkdtempSync(path.join(tmpdir(), 'eas-invoice-sign-'))
  const file = path.join(dir, 'store.json')
  const { writeFileSync } = await import('node:fs')
  writeFileSync(file, JSON.stringify(data))
  try {
    const store = new Store(file)
    await store.bootstrap()
    await run(store)
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value == null) delete process.env[key]
      else process.env[key] = value
    }
  }
}

function storeData(store: Store): StoreData {
  return (store as unknown as { data: StoreData }).data
}

describe('signatures on invoices', { concurrency: false }, () => {
  test('unsigned invoice omits the signature block', async () => {
    const { data } = fixture()
    const result = await render(data)
    assert.equal(result.doc.signatureName, '')
    assert.equal(result.html, '')
    assert.doesNotMatch(result.text, /Customer name \(printed\)|Customer signature|Approved and signed by|Signed electronically/)
    assert.match(result.text, /support@expressairsolutions\.com/)
    assert.match(result.text, /470/)
    assert.equal(result.text.toLowerCase().includes('enterprisescrowder'), false)
    await withStore(async (store) => {
      const preview = await store.previewDocument('job_ivy', 'invoice')
      assert.equal(preview.document.signatureName, '')
      const invoice = await store.invoiceById('inv-signature-test')
      assert.equal(invoice.signatureName, '')
    })
  })

  test('signature captured in the app appears on the invoice PDF, preview, and invoice page', async () => {
    const base = await render(fixture().data)
    await withStore(async (store) => {
      await store.signJob('job_ivy', { signatureName: 'Phone Signer', signatureDataUrl: png })
      const preview = await store.previewDocument('job_ivy', 'invoice')
      const text = pdfPlainText(Buffer.from(preview.pdfBase64, 'base64'))
      assert.match(text, /Approved and signed by Phone Signer on .* ET/)
      assert.ok(await images(Buffer.from(preview.pdfBase64, 'base64')) > base.images)
      const doc = preview.document as typeof preview.document & { signatureDataUrl?: string }
      assert.equal(doc.signatureDataUrl, png)
      assert.ok(doc.signedAt)
      const invoice = await store.invoiceById('inv-signature-test')
      assert.equal(invoice.signatureName, 'Phone Signer')
      assert.equal(invoice.signatureDataUrl, png)
      const html = renderToStaticMarkup(createElement(InvoiceSignatures, { name: invoice.signatureName, image: invoice.signatureDataUrl, signedAt: invoice.signedAt }))
      assert.match(html, /Phone Signer/)
      assert.match(html, /data:image\/png/)
    })
  })

  test('a signed estimate and a JPEG signature are included', async () => {
    const base = await render(fixture().data)
    const { data, job, customer } = fixture()
    const jpeg = 'data:image/jpeg;base64,' + readFileSync(new URL('./sample-ivy-after.jpg', import.meta.url)).toString('base64')
    data.estimates.push({ id: 'est-signature', customerId: customer.id, techId: null, status: 'signed', lines: [], note: '', signatureName: 'Estimate Signer', signatureDataUrl: jpeg, signedAt, createdAt: signedAt, jobId: job.id })
    const result = await render(data)
    assert.equal(result.doc.signatureDataUrl, jpeg)
    assert.match(result.text, /Approved and signed by Estimate Signer on Dec 28, 2026, 6:14 PM ET/)
    assert.equal(result.images, base.images + 1)
    assert.match(result.html, /Estimate Signer/)
  })

  test('remote signature is read from the estimates site when the CRM marked the job signed first', async () => {
    const base = await render(fixture().data)
    const { data, job } = fixture()
    job.paySignName = 'Signed in CRM'
    job.paySignDataUrl = 'data:image/png;base64,crm'
    job.paySignedAt = '2026-12-28T23:15:32.641Z'
    job.estimateSignToken = 'remote-invoice-file'
    const calls: string[] = []
    const fake = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      calls.push((init?.method ?? 'GET') + ' ' + url)
      if (url === 'https://estimates.example.test/api/v1/estimates/remote-invoice-file') {
        assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer test-estimates-key')
        return new Response(JSON.stringify({ status: 'approved', signed_at: signedAt, signer_name: 'Remote Signer', signature_file_id: 'file-1' }))
      }
      if (url === 'https://estimates.example.test/api/e/remote-invoice-file/files/file-1') return new Response(Buffer.from(png.split(',')[1], 'base64'))
      throw new Error('Unexpected request ' + url)
    }) as typeof fetch
    const before = JSON.stringify(data)
    const result = await render(data, fake)
    assert.equal(result.doc.signatureName, 'Remote Signer')
    assert.equal(result.doc.signatureDataUrl, png)
    assert.equal(result.doc.signedAt, signedAt)
    assert.ok(result.images > base.images)
    assert.match(result.text, /Approved and signed by Remote Signer on Dec 28, 2026, 6:14 PM ET/)
    assert.doesNotMatch(result.text, /Signed in CRM/)
    assert.match(result.html, /Remote Signer/)
    assert.match(result.html, /6:14 PM ET/)
    assert.equal(JSON.stringify(data), before)
    await render(data, fake)
    assert.equal(calls.length, 2)
    assert.ok(calls.every((call) => call.startsWith('GET ')))
  })

  test('remote signature not yet recorded locally is still put on the invoice', async () => {
    const { data, job } = fixture()
    job.estimateSignToken = 'remote-invoice-inline'
    const fake = (async () => new Response(JSON.stringify({ status: 'approved', signed_at: signedAt, signer_name: 'Inline Remote', signature_png: png }))) as typeof fetch
    const result = await render(data, fake)
    assert.equal(result.doc.signatureName, 'Inline Remote')
    assert.equal(result.doc.signatureDataUrl, png)

    const unsigned = fixture()
    unsigned.job.estimateSignToken = 'remote-invoice-waiting'
    const waiting = (async () => new Response(JSON.stringify({ status: 'awaiting_approval' }))) as typeof fetch
    const none = await render(unsigned.data, waiting)
    assert.equal(none.html, '')
    assert.doesNotMatch(none.text, /Customer signature/)
  })

  test('store retrieves a remote signature for the preview and the invoice page', async () => {
    const original = globalThis.fetch
    await withStore(async (store) => {
      const job = storeData(store).jobs.find((entry) => entry.id === 'job_ivy')!
      job.estimateSignToken = 'remote-store-preview'
      job.paySignName = 'Signed in CRM'
      job.paySignedAt = signedAt
      job.paySignDataUrl = 'data:image/png;base64,crm'
      process.env.EAS_ESTIMATES_API_KEY = remoteEnv.EAS_ESTIMATES_API_KEY
      process.env.EAS_ESTIMATES_URL = remoteEnv.EAS_ESTIMATES_URL
      globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
        if (String(input).startsWith('https://estimates.example.test/api/v1/estimates/remote-store-preview')) {
          return new Response(JSON.stringify({ status: 'approved', signed_at: signedAt, signer_name: 'Stored Remote', signature_png: png }))
        }
        throw new Error('Unexpected request')
      }) as typeof fetch
      try {
        const invoice = await store.invoiceById('inv-signature-test')
        assert.equal(invoice.signatureName, 'Stored Remote')
        assert.equal(invoice.signatureDataUrl, png)
        const preview = await store.previewDocument('job_ivy', 'invoice')
        assert.equal(preview.document.signatureName, 'Stored Remote')
      } finally {
        globalThis.fetch = original
      }
    })
  })

  test('CRM-only signature and an unavailable estimates site show the name, date, and signed electronically', async () => {
    const base = await render(fixture().data)
    const { data, job, customer } = fixture()
    job.paySignName = 'Signed in CRM'
    job.paySignDataUrl = 'data:image/png;base64,crm'
    job.paySignedAt = signedAt
    customer.notes = 'Mister Brush private note'
    const result = await render(data)
    assert.equal(result.images, base.images)
    assert.equal(result.doc.signatureName, customer.name)
    assert.match(result.text, /Signed electronically/)
    assert.match(result.text, /Dec 28, 2026/)
    assert.match(result.html, /Signed electronically/)
    assert.doesNotMatch(result.html, /<img|Signed in CRM|Mister Brush/)
    assert.doesNotMatch(result.text, /Signed in CRM|Mister Brush/)

    job.estimateSignToken = 'remote-invoice-down'
    const down = (async () => { throw new Error('offline') }) as typeof fetch
    const fallback = await render(data, down)
    assert.equal(fallback.doc.signatureName, customer.name)
    assert.match(fallback.text, /Signed electronically/)
  })

  test('every signed change order is labeled on the invoice, and unsigned ones are left out', async () => {
    const base = await render(fixture().data)
    const { data, job } = fixture()
    job.paySignName = 'Original Signer'
    job.paySignDataUrl = png
    job.paySignedAt = signedAt
    data.changeOrders.push(change(job.id, 1, 'signed', 'First Change'), change(job.id, 2, 'pending', 'Pending Change'))
    for (let n = 3; n <= 10; n++) data.changeOrders.push(change(job.id, n, 'signed', 'Change Signer ' + n))
    const result = await render(data)
    assert.match(result.text, /Change order CO1 signed by First Change on Dec 28, 2026, 6:14 PM ET/)
    assert.match(result.text, /Change order CO10 signed by Change Signer 10/)
    assert.doesNotMatch(result.text, /Change order CO2/)
    assert.equal(result.doc.changeOrderSignatures?.length, 9)
    assert.match(result.html, /Change order CO1 signature/)
    assert.ok(result.images > base.images + 9)
    const pdf = await PDFDocument.load(result.pdf)
    assert.ok(pdf.getPageCount() > (await PDFDocument.load(base.pdf)).getPageCount())

    job.paySignName = ''
    job.paySignDataUrl = ''
    job.paySignedAt = null
    const onlyChanges = await render(data)
    assert.match(onlyChanges.text, /Change order CO1 signed by First Change/)
    assert.doesNotMatch(onlyChanges.text, /Approved and signed by/)
  })

  test('the invoice sent by text and email carries the signature', async () => {
    const { data, job, customer } = fixture()
    customer.notes = ''
    job.paySignName = 'Sent Signer'
    job.paySignDataUrl = png
    job.paySignedAt = signedAt
    data.crmLinks = (data.crmLinks ?? []).filter((link) => !(link.kind === 'contact' && link.localId === customer.id))
    data.crmLinks.push({ kind: 'contact', localId: customer.id, remoteId: 'contact_test' } as StoreData['crmLinks'][number])
    data.documentSends = []
    let uploaded = Buffer.alloc(0)
    const messages: { type: string; attachments?: string[] }[] = []
    const fake = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/contacts/contact_test') && !url.includes('/notes')) return new Response(JSON.stringify({ contact: { id: 'contact_test', phone: '4045550199', email: 'test.client@example.com', tags: [] } }))
      if (url.includes('/medias/upload-file')) {
        const form = init?.body
        if (form instanceof FormData) {
          for (const value of form.values()) {
            if (typeof value !== 'string') uploaded = Buffer.from(await value.arrayBuffer())
          }
        }
        return new Response(JSON.stringify({ fileId: 'file_1', url: 'https://files.example/invoice.pdf', id: 'file_1' }))
      }
      if (url.includes('/medias/files')) return new Response(JSON.stringify({ files: [] }))
      if (url.includes('/medias/folder')) return new Response(JSON.stringify({ id: 'folder_1' }))
      if (url.includes('/conversations/messages')) {
        messages.push(JSON.parse(String(init?.body ?? '{}')))
        return new Response(JSON.stringify({ messageId: 'msg_' + messages.length }))
      }
      if (url.includes('/notes')) return new Response(JSON.stringify({ note: { id: 'note_1' } }))
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    const sent = await sendDocument({
      data, job, kind: 'invoice', message: '', confirmSend: 'SEND', resend: false, actor: 'test',
      env: { SAMPLE_DATA: 'off', HIGHLEVEL_SEND: '1', HIGHLEVEL_TOKEN: 'test-token', HIGHLEVEL_LOCATION_ID: 'location-test' },
      fetchImpl: fake,
    })
    assert.equal(sent.blocked, undefined)
    assert.deepEqual(messages.map((message) => message.type), ['SMS', 'Email'])
    assert.match(pdfPlainText(uploaded), /Approved and signed by Sent Signer on Dec 28, 2026, 6:14 PM ET/)
  })
})
