import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.ts'
import { pdfPlainText, renderDocumentPdf } from './estimatePdf.ts'
import { estimateSignMessage } from './estimatesApi.ts'
import { documentName } from './pilotPdf.ts'

async function j(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  const body = await res.json() as Record<string, unknown>
  return { status: res.status, body }
}

describe('estimate PDF and remote signing', { concurrency: false }, () => {
  test('the estimate PDF uses the estimates-app contact and keeps the usual file names', async () => {
    const pdf = await renderDocumentPdf({
      kind: 'estimate',
      number: 'EAS-1',
      customerName: 'Ivy Chen',
      customerPhone: '(404) 555-0115',
      serviceAddress: '2100 Henderson Mill Rd, Atlanta, GA 30345',
      issuedDate: '2026-12-26',
      validUntil: '2027-01-25',
      lines: [{ name: 'Air duct cleaning', description: 'Supply and return vents.', quantity: 1, price: 349 }],
      subtotal: 349,
      surcharge: 0,
      total: 349,
      paid: false,
      payments: [],
      signatureName: '',
      signaturePng: null,
      signedAt: null,
      photos: [],
    })
    const text = pdfPlainText(pdf)
    assert.match(text, /ESTIMATE/)
    assert.match(text, /Express Air Solutions/)
    assert.match(text, /support@expressairsolutions\.com/)
    assert.match(text, /Thank you for choosing Express Air Solutions/)
    assert.equal(text.toLowerCase().includes('gmail.com'), false)
    assert.equal(text.includes('enterprisescrowder'), false)
    assert.equal(documentName('Estimate', 'Ivy Chen', 'EAS-1'), 'Estimate_Ivy_Chen_EAS-1.pdf')
    assert.equal(documentName('Estimate', 'Ivy Chen', 'EAS-1', '_SIGNED'), 'Estimate_Ivy_Chen_EAS-1_SIGNED.pdf')
    assert.equal(documentName('Estimate', 'Ivy Chen', 'EAS-1', '_CO1'), 'Estimate_Ivy_Chen_EAS-1_CO1.pdf')
    assert.equal(documentName('Invoice', 'Owen Brooks', 'INV-OWEN', '_PAID'), 'Invoice_Owen_Brooks_INV-OWEN_PAID.pdf')
    assert.match(estimateSignMessage('Ivy Chen', 'https://estimates.expressairsolutions.com/e/tok'), /estimates\.expressairsolutions\.com\/e\/tok/)
  })

  test('send estimate creates the remote estimate and texts the signing link, and a signed webhook unlocks pay', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      EAS_ESTIMATES_API_KEY: process.env.EAS_ESTIMATES_API_KEY,
      EAS_ESTIMATES_URL: process.env.EAS_ESTIMATES_URL,
      EAS_ESTIMATES_WEBHOOK_TOKEN: process.env.EAS_ESTIMATES_WEBHOOK_TOKEN,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'off'
    delete process.env.DATABASE_URL
    process.env.HIGHLEVEL_SEND = '1'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    process.env.EAS_ESTIMATES_API_KEY = 'estimate-key-test'
    process.env.EAS_ESTIMATES_URL = 'https://estimates.example.test'
    process.env.EAS_ESTIMATES_WEBHOOK_TOKEN = 'webhook-key-test'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-remote-'))
    const file = path.join(dir, 'store.json')
    const { Store } = await import('./store.ts')
    const store = new Store(file)
    const { app } = createApp(file, store)
    const server = app.listen(0, '127.0.0.1')
    const port = await new Promise<number>((resolve) => {
      server.once('listening', () => resolve((server.address() as AddressInfo).port))
    })
    const close = () => new Promise<void>((done, reject) => server.close((err) => (err ? reject(err) : done())))
    const base = `http://127.0.0.1:${port}`
    const calls: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith(base)) return original(input, init)
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      if (url === 'https://estimates.example.test/api/v1/estimates' && init?.method === 'POST') {
        const payload = JSON.parse(String(init.body ?? '{}')) as { contact?: { name?: string }; line_items?: unknown[]; photos?: unknown[] }
        assert.equal(payload.contact?.name, 'TEST Client')
        assert.ok((payload.line_items ?? []).length > 0)
        assert.equal(String(init.headers && (init.headers as Record<string, string>).Authorization), 'Bearer estimate-key-test')
        return new Response(JSON.stringify({
          id: 'est_remote',
          token: 'sign-token-1',
          number: 'EAS-TEST-1',
          url: 'https://estimates.example.test/e/sign-token-1',
        }), { status: 201 })
      }
      if (url.includes('/contacts/contact_test') && !url.includes('/notes') && !url.includes('/tags')) {
        return new Response(JSON.stringify({ contact: { id: 'contact_test', name: 'TEST Client', phone: '4045550199', email: 'test.client@example.com', tags: [] } }), { status: 200 })
      }
      if (url.includes('/conversations/messages')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { message?: string; html?: string }
        const text = `${body.message ?? ''} ${body.html ?? ''}`
        assert.match(text, /https:\/\/estimates\.example\.test\/e\/sign-token-1/)
        assert.equal(text.includes('/jobs/'), false)
        return new Response(JSON.stringify({ messageId: 'msg_est', status: 'pending' }), { status: 201 })
      }
      if (url.includes('/notes')) return new Response(JSON.stringify({ note: { id: 'note_1' } }), { status: 201 })
      if (url.includes('/calendars/events') || url.includes('/contacts/')) return new Response(JSON.stringify({ events: [], notes: [], contact: { id: 'contact_test', name: 'TEST Client', phone: '4045550199', email: 'test.client@example.com', tags: [] } }), { status: 200 })
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    try {
      const start = new Date(Date.now() + 60 * 60 * 1000).toISOString()
      await store.importHighLevel(async (input) => {
        const url = String(input)
        if (url.includes('/calendars/events')) {
          const calendarId = new URL(url).searchParams.get('calendarId')
          if (calendarId === 'CNxLh9BFTMyTKqOI1mZh') {
            return new Response(JSON.stringify({ events: [{ id: 'appt_test', calendarId, contactId: 'contact_test', startTime: start, endTime: start, title: 'TEST Client' }] }), { status: 200 })
          }
          return new Response(JSON.stringify({ events: [] }), { status: 200 })
        }
        if (url.includes('/contacts/contact_test/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
        if (url.includes('/contacts/contact_test')) {
          return new Response(JSON.stringify({ contact: { id: 'contact_test', name: 'TEST Client', phone: '4045550199', email: 'test.client@example.com', tags: [] } }), { status: 200 })
        }
        return new Response('{}', { status: 404 })
      })
      const boot = await store.bootstrap()
      const job = boot.jobs.find((entry) => entry.id.startsWith('job_hl_'))
      assert.ok(job)
      await store.saveEstimate({ customerId: job!.customerId, jobId: job!.id, lines: job!.lines.map((line) => ({ name: line.name, price: line.price })), note: '' })
      const sent = await store.sendCustomerDocument(job!.id, { kind: 'estimate', confirmSend: 'SEND' })
      assert.ok(sent.sends.length > 0)
      assert.ok(calls.some((call) => call === 'POST https://estimates.example.test/api/v1/estimates'))
      assert.ok(calls.some((call) => call.includes('/conversations/messages')))

      await assert.rejects(() => store.sendPayLink(job!.id, base), /sign/i)

      const denied = await j(`${base}/api/estimates/signed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer wrong' },
        body: JSON.stringify({ event: 'estimate.signed', estimateNumber: 'EAS-TEST-1', signerName: 'TEST Client', signedAt: new Date().toISOString(), signPageUrl: 'https://estimates.example.test/e/sign-token-1' }),
      })
      assert.equal(denied.status, 401)

      const signed = await j(`${base}/api/estimates/signed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer webhook-key-test' },
        body: JSON.stringify({ event: 'estimate.signed', estimateNumber: 'EAS-TEST-1', signerName: 'TEST Client', signedAt: new Date().toISOString(), signPageUrl: 'https://estimates.example.test/e/sign-token-1', contactId: 'contact_test' }),
      })
      assert.equal(signed.status, 200)
      const after = await store.bootstrap()
      const signedJob = after.jobs.find((entry) => entry.id === job!.id)
      assert.equal(signedJob?.estimateRemoteStatus, 'approved')
      assert.equal(signedJob?.paySignName, 'TEST Client')
    } finally {
      globalThis.fetch = original
      await close()
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

  test('a remote signature leaves a signed notice on the job, once, and the pending check finds signatures without the webhook', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      EAS_ESTIMATES_API_KEY: process.env.EAS_ESTIMATES_API_KEY,
      EAS_ESTIMATES_URL: process.env.EAS_ESTIMATES_URL,
      EAS_ESTIMATES_WEBHOOK_TOKEN: process.env.EAS_ESTIMATES_WEBHOOK_TOKEN,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'off'
    delete process.env.DATABASE_URL
    process.env.HIGHLEVEL_SEND = '1'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    process.env.EAS_ESTIMATES_API_KEY = 'estimate-key-test'
    process.env.EAS_ESTIMATES_URL = 'https://estimates.example.test'
    process.env.EAS_ESTIMATES_WEBHOOK_TOKEN = 'webhook-key-test'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-signed-notice-'))
    const file = path.join(dir, 'store.json')
    const { Store } = await import('./store.ts')
    const store = new Store(file)
    const { app } = createApp(file, store)
    const server = app.listen(0, '127.0.0.1')
    const port = await new Promise<number>((resolve) => {
      server.once('listening', () => resolve((server.address() as AddressInfo).port))
    })
    const close = () => new Promise<void>((done, reject) => server.close((err) => (err ? reject(err) : done())))
    const base = `http://127.0.0.1:${port}`
    let remoteApproved = false
    const original = globalThis.fetch
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith(base)) return original(input, init)
      if (url === 'https://estimates.example.test/api/v1/estimates' && init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 'est_remote', token: 'sign-token-n', number: 'EAS-TEST-N', url: 'https://estimates.example.test/e/sign-token-n' }), { status: 201 })
      }
      if (url.startsWith('https://estimates.example.test/api/v1/estimates/sign-token-n')) {
        return new Response(JSON.stringify(remoteApproved ? { status: 'approved', signed_at: '2026-12-28T23:20:00.000Z', signer_name: 'TEST Notice' } : { status: 'sent' }), { status: 200 })
      }
      if (url.includes('/conversations/messages')) return new Response(JSON.stringify({ messageId: 'msg_est', status: 'pending' }), { status: 201 })
      if (url.includes('/calendars/events')) {
        const calendarId = new URL(url).searchParams.get('calendarId')
        if (calendarId === 'CNxLh9BFTMyTKqOI1mZh') {
          const start = new Date(Date.now() + 60 * 60 * 1000).toISOString()
          return new Response(JSON.stringify({ events: [{ id: 'appt_notice', calendarId, contactId: 'contact_notice', startTime: start, endTime: start, title: 'TEST Notice' }] }), { status: 200 })
        }
        return new Response(JSON.stringify({ events: [] }), { status: 200 })
      }
      if (url.includes('/contacts/contact_notice')) return new Response(JSON.stringify({ notes: [], contact: { id: 'contact_notice', name: 'TEST Notice', phone: '4045550177', email: 'notice@example.com', tags: [] } }), { status: 200 })
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    try {
      await store.importHighLevel(globalThis.fetch)
      const boot = await store.bootstrap()
      const job = boot.jobs.find((entry) => entry.id.startsWith('job_hl_'))
      assert.ok(job)
      await store.saveEstimate({ customerId: job!.customerId, jobId: job!.id, lines: job!.lines.map((line) => ({ name: line.name, price: line.price })), note: '' })
      await store.sendCustomerDocument(job!.id, { kind: 'estimate', confirmSend: 'SEND' })

      // Not signed yet: the check finds nothing.
      const none = await store.checkPendingSignatures()
      assert.equal(none.signed, 0)
      assert.equal((await store.bootstrap()).jobs.find((entry) => entry.id === job!.id)?.remoteSignedAt ?? null, null)

      // The customer signs on the estimates site; the app's periodic check picks it up.
      remoteApproved = true
      const found = await store.checkPendingSignatures()
      assert.equal(found.signed, 1)
      const after = await store.bootstrap()
      const signedJob = after.jobs.find((entry) => entry.id === job!.id)
      assert.equal(signedJob?.estimateRemoteStatus, 'approved')
      assert.equal(signedJob?.remoteSignedAt, '2026-12-28T23:20:00.000Z')
      const notes = after.activity.filter((row) => row.jobId === job!.id && row.text.includes('signed the estimate'))
      assert.equal(notes.length, 1)
      assert.equal(notes[0]?.text, '✅ TEST Notice signed the estimate – you can start / take payment')
      assert.equal(notes[0]?.createdAt, '2026-12-28T23:20:00.000Z')

      // A later webhook for the same signature does not add a second notice.
      const again = await j(`${base}/api/estimates/signed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer webhook-key-test' },
        body: JSON.stringify({ event: 'estimate.signed', estimateNumber: 'EAS-TEST-N', signerName: 'TEST Notice', signedAt: '2026-12-28T23:20:00.000Z', signPageUrl: 'https://estimates.example.test/e/sign-token-n' }),
      })
      assert.equal(again.status, 200)
      const repeat = await store.checkPendingSignatures()
      assert.equal(repeat.signed, 0)
      const final = await store.bootstrap()
      assert.equal(final.activity.filter((row) => row.jobId === job!.id && row.text.includes('signed the estimate')).length, 1)

      const notice = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'signedNotice.tsx'), 'utf8')
      assert.match(notice, /signed the estimate – you can start \/ take payment/)
      assert.match(notice, /signed-toast/)
      assert.match(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'showUp.tsx'), 'utf8'), /<SignedNotice job=\{job\} compact \/>/)
      assert.match(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'job.tsx'), 'utf8'), /<SignedNotice job=\{job\} \/>/)
    } finally {
      globalThis.fetch = original
      await close()
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})
