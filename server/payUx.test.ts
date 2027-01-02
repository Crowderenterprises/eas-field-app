import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runAs } from './access.ts'
import { createApp } from './app.ts'
import { Store } from './store.ts'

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
  test('the tech take-payment screen leads with Tap to Pay, then the payment link', () => {
    const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src')
    const hub = readFileSync(path.join(root, 'flows.tsx'), 'utf8')
    const job = readFileSync(path.join(root, 'job.tsx'), 'utf8')
    const hubBlock = hub.slice(hub.indexOf('data-testid="pay-hub-actions"'), hub.indexOf('data-testid="pay-hub-actions"') + 2800)
    const jobBlock = job.slice(job.indexOf('data-testid="job-pay-actions"'), job.indexOf('data-testid="job-pay-actions"') + 1400)
    assert.ok(hubBlock.indexOf('data-testid="tap-pay-hub"') < hubBlock.indexOf('data-testid="send-pay-link-hub"'))
    assert.ok(hubBlock.indexOf('data-testid="send-pay-link-hub"') < hubBlock.indexOf('data-testid="take-payment-zelle"'))
    assert.ok(hubBlock.indexOf('data-testid="take-payment-zelle"') < hubBlock.indexOf('data-testid="send-zelle"'))
    assert.ok(hubBlock.indexOf('data-testid="send-zelle"') < hubBlock.indexOf('data-testid="take-payment-cash"'))
    assert.ok(jobBlock.indexOf('data-testid="zelle-pending-link"') < jobBlock.indexOf('data-testid="job-cash"'))
    assert.match(hub, /Send Zelle/)
    const techZelle = hub.slice(hub.indexOf('data-testid="take-payment-zelle"'), hub.indexOf('data-testid="send-zelle"'))
    assert.match(techZelle, /audience="tech"/)
    assert.equal(techZelle.includes('copy-zelle'), false)
    const techPanel = hub.slice(hub.indexOf("audience === 'tech'"), hub.indexOf("data-testid=\"customer-zelle-view\""))
    assert.match(techPanel, /data-testid="zelle-details"/)
    assert.equal(techPanel.includes('copy-zelle'), false)
    assert.equal(techPanel.includes('zelle-steps'), false)
    const customerPanel = hub.slice(hub.indexOf('data-testid="customer-zelle-view"'), hub.indexOf('export function ZelleQrPage'))
    assert.match(customerPanel, /Open your bank app and choose Zelle\./)
    assert.match(customerPanel, /Or scan this QR code in your bank app\./)
    assert.match(customerPanel, /copy-zelle-tag/)
    assert.match(customerPanel, /copy-zelle-amount/)
    assert.match(customerPanel, /copy-zelle-memo/)
    assert.match(job, /Send invoice and photos/)
    assert.match(hubBlock, /btn tap-launch" to=\{`\/jobs\/\$\{job\.id\}\/tap-stripe`\} data-testid="tap-pay-hub"/)
    assert.match(hubBlock, /Send payment link/)
    assert.match(hubBlock, /btn secondary pay-small/)
    assert.ok(jobBlock.indexOf('data-testid="job-tap"') < jobBlock.indexOf('data-testid="send-pay-link"'))
    assert.ok(jobBlock.indexOf('data-testid="send-pay-link"') < jobBlock.indexOf('data-testid="show-zelle-qr"'))
    const payPage = hub.slice(hub.indexOf('export function PayPage'))
    assert.match(payPage, /data-testid="pay-securely"/)
    assert.match(payPage, /Pay \{money\(round2\(view\.balance \+ tipAmount\(\)\)\)\} securely/)
    assert.equal(payPage.includes('Review total'), false)
    assert.equal((payPage.match(/Pay over time with Affirm or Klarna/g) ?? []).length, 0)
    assert.equal(/cash/i.test(payPage), false)
  })

  test('a pay link is emailed when the customer has no phone', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'off'
    delete process.env.DATABASE_URL
    process.env.HIGHLEVEL_SEND = '1'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-pay-email-'))
    const store = new Store(path.join(dir, 'store.json'))
    const sent: { type?: string; emailTo?: string; toNumber?: string }[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/conversations/messages')) {
        sent.push(JSON.parse(String(init?.body ?? '{}')) as { type?: string; emailTo?: string })
        return new Response(JSON.stringify({ messageId: 'msg_pay', status: 'pending' }), { status: 201 })
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    try {
      const start = new Date(Date.now() + 60 * 60 * 1000).toISOString()
      await store.importHighLevel(async (input) => {
        const url = String(input)
        if (url.includes('/calendars/events')) {
          const calendarId = new URL(url).searchParams.get('calendarId')
          if (calendarId === 'CNxLh9BFTMyTKqOI1mZh') {
            return new Response(JSON.stringify({ events: [{ id: 'appt_mail', calendarId, contactId: 'contact_mail', startTime: start, endTime: start, title: 'TEST Mail' }] }), { status: 200 })
          }
          return new Response(JSON.stringify({ events: [] }), { status: 200 })
        }
        if (url.includes('/contacts/contact_mail/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
        if (url.includes('/contacts/contact_mail')) {
          return new Response(JSON.stringify({ contact: { id: 'contact_mail', name: 'TEST Mail', phone: '', email: 'mail.client@example.com', tags: [] } }), { status: 200 })
        }
        return new Response('{}', { status: 404 })
      })
      const boot = await store.bootstrap()
      const job = boot.jobs.find((entry) => entry.id.startsWith('job_hl_'))
      assert.ok(job)
      await store.signJob(job!.id, { signatureName: 'TEST Mail', signatureDataUrl: signPng })
      const result = await store.sendPayLink(job!.id, 'http://127.0.0.1:9')
      assert.equal(result.texted, false)
      assert.equal(result.emailed, true)
      assert.equal(result.link.sentVia, 'email')
      assert.equal(sent.length, 1)
      assert.equal(sent[0]?.type, 'Email')
      assert.equal(sent[0]?.emailTo, 'mail.client@example.com')
      assert.match(result.detail, /emailed/)
    } finally {
      globalThis.fetch = original
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

  test('office Zelle confirm texts the customer, then the job is paid', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'off'
    delete process.env.DATABASE_URL
    process.env.HIGHLEVEL_SEND = '1'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-zelle-confirm-'))
    const store = new Store(path.join(dir, 'store.json'))
    const sent: { type?: string; message?: string; toNumber?: string }[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/conversations/messages')) {
        sent.push(JSON.parse(String(init?.body ?? '{}')) as { type?: string; message?: string; toNumber?: string })
        return new Response(JSON.stringify({ messageId: 'msg_zelle', status: 'pending' }), { status: 201 })
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    try {
      const start = new Date(Date.now() + 60 * 60 * 1000).toISOString()
      await store.importHighLevel(async (input) => {
        const url = String(input)
        if (url.includes('/calendars/events')) {
          const calendarId = new URL(url).searchParams.get('calendarId')
          if (calendarId === 'CNxLh9BFTMyTKqOI1mZh') {
            return new Response(JSON.stringify({ events: [{ id: 'appt_zelle', calendarId, contactId: 'contact_zelle', startTime: start, endTime: start, title: 'TEST Zelle' }] }), { status: 200 })
          }
          return new Response(JSON.stringify({ events: [] }), { status: 200 })
        }
        if (url.includes('/contacts/contact_zelle/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
        if (url.includes('/contacts/contact_zelle')) {
          return new Response(JSON.stringify({ contact: { id: 'contact_zelle', name: 'Helen Cho', phone: '4705550101', email: 'helen@example.com', tags: [] } }), { status: 200 })
        }
        return new Response('{}', { status: 404 })
      })
      const boot = await store.bootstrap()
      const job = boot.jobs.find((entry) => entry.id.startsWith('job_hl_'))
      assert.ok(job)
      await store.signJob(job!.id, { signatureName: 'Helen Cho', signatureDataUrl: signPng })
      const confirmed = await runAs({ role: 'office', techId: null, name: 'Office', userId: 'office' }, () => store.receiveZelle(job!.id, {}))
      assert.equal(confirmed.paid, true)
      await store.flushBackground()
      // Owner rule (Dec 28, 2026): a customer with a phone and an email gets both.
      assert.equal(sent.length, 2)
      assert.equal(sent[0]?.type, 'SMS')
      assert.equal(sent[0]?.toNumber, '4705550101')
      assert.equal((sent[1] as { type?: string; emailTo?: string })?.type, 'Email')
      assert.equal((sent[1] as { type?: string; emailTo?: string })?.emailTo, 'helen@example.com')
      assert.match(String(sent[0]?.message), /^Hi Helen, we received your Zelle payment of \$/)
      assert.match(String(sent[0]?.message), /Thank you for choosing Express Air Solutions! Questions\? Call \(470\) 470-4078\.$/)
    } finally {
      globalThis.fetch = original
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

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
        headers: { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_devin' },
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
      const helenBoot = await j(`${base}/api/bootstrap`)
      const helen = (helenBoot.body.jobs as { id: string; jobNumber: number }[]).find((job) => job.id === 'job_helen')
      const helenCode = `EAS-${helen?.jobNumber}`
      assert.match(helenCode, /^EAS-\d+$/)
      assert.equal((view.body.zelle as { memo: string }).memo, helenCode)
      assert.equal(view.body.jobCode, helenCode)
      assert.equal(JSON.stringify(view.body).includes('zellepay.com'), false)
      assert.equal(JSON.stringify(view.body).includes('enroll.zellepay'), false)

      const techConfirm = await j(`${base}/api/jobs/job_helen/payments/zelle-received`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_devin' },
        body: JSON.stringify({ amount: 478 }),
      })
      assert.equal(techConfirm.status, 403)
      const pending = await j(`${base}/api/jobs/job_helen/payments/zelle`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_devin' },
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
