import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { pdfPlainText } from './estimatePdf.ts'
import { Store } from './store.ts'
import { pilotJobWindow } from './highlevelImport.ts'

const jpeg = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'sample-ivy-after.jpg'))

function restore(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
}

describe('document send and pilot store', { concurrency: false }, () => {
  test('invoice PDF puts labeled photo pages after the invoice', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-pdf-'))
    const store = new Store(path.join(dir, 'store.json'))
    const data = await store.bootstrap()
    const job = data.jobs.find((entry) => entry.id === 'job_ivy')
    assert.ok(job)
    const preview = await store.previewDocument(job!.id, 'invoice')
    const built = { fileName: preview.fileName, labels: preview.labels, pdf: Buffer.from(preview.pdfBase64, 'base64') }
    const text = pdfPlainText(built.pdf)
    assert.match(built.fileName, /^Invoice_Ivy_Chen_/)
    assert.match(text, /INVOICE/)
    assert.match(text, /support@expressairsolutions\.com/)
    assert.match(text, /470/)
    assert.equal(text.includes('enterprisescrowder'), false)
    assert.ok(built.labels.includes('Flue BEFORE'))
    assert.ok(built.labels.includes('Flue AFTER'))
    assert.ok(built.pdf.length > jpeg.length)
  })

  test('SAMPLE_DATA=off keeps the store in memory and does not write the file', async () => {
    const previous = { SAMPLE_DATA: process.env.SAMPLE_DATA, DATABASE_URL: process.env.DATABASE_URL }
    process.env.SAMPLE_DATA = 'off'
    delete process.env.DATABASE_URL
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-memory-'))
    const file = path.join(dir, 'store.json')
    try {
      const store = new Store(file)
      const boot = await store.bootstrap()
      assert.equal((boot.jobs as unknown[]).length, 0)
      assert.equal((boot.techs as { name: string }[])[0]?.name, 'Ben')
      assert.equal(existsSync(file), false)
      const window = pilotJobWindow(new Date('2026-12-26T17:00:00Z'))
      assert.equal(window.startDate, '2026-12-14')
      assert.equal(window.endDate, '2027-02-21')
    } finally {
      restore(previous)
    }
  })

  test('preview builds the PDF and send stays off until HIGHLEVEL_SEND, with Mister Brush and resend guards', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'off'
    delete process.env.DATABASE_URL
    delete process.env.HIGHLEVEL_SEND
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-send-'))
    const store = new Store(path.join(dir, 'store.json'))
    const calls: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      if (url.includes('/contacts/contact_test') && !url.includes('/notes') && !url.includes('/tags')) {
        return new Response(JSON.stringify({ contact: { id: 'contact_test', name: 'TEST Client', phone: '4045550199', email: 'test.client@example.com', tags: ['mister brush'], dnd: true } }), { status: 200 })
      }
      if (url.includes('/medias/files')) return new Response(JSON.stringify({ files: [] }), { status: 200 })
      if (url.includes('/medias/folder')) return new Response(JSON.stringify({ id: 'folder_1' }), { status: 200 })
      if (url.includes('/medias/upload-file')) return new Response(JSON.stringify({ fileId: 'file_1', url: 'https://files.example/invoice.pdf' }), { status: 200 })
      if (url.includes('/notes')) return new Response(JSON.stringify({ note: { id: 'note_1' } }), { status: 201 })
      if (url.includes('/conversations/messages')) return new Response(JSON.stringify({ messageId: 'msg_1', status: 'pending' }), { status: 201 })
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    try {
      await store.importHighLevel(async () => new Response('{}', { status: 404 }))
      const data = await store.bootstrap()
      assert.equal((data.jobs as unknown[]).length, 0)
      // Seed one linked job through a direct import-shaped update by sending a preview after manual insert.
      const live = store as unknown as { data?: never }
      void live
      const previewMissing = store.previewDocument('missing', 'invoice').then(() => 'ok', (error: Error) => error.message)
      assert.equal(await previewMissing, 'Job not found.')

      process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
      process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
      const start = new Date(Date.now() + 60 * 60 * 1000).toISOString()
      await store.importHighLevel(async (input) => {
        const url = String(input)
        if (url.includes('/calendars/events')) {
          const calendarId = new URL(url).searchParams.get('calendarId')
          if (calendarId === 'wndZ45o0L2YaCMdSUlnZ') {
            return new Response(JSON.stringify({ events: [{ id: 'appt_test', calendarId, contactId: 'contact_test', startTime: start, endTime: start, title: 'TEST Client' }] }), { status: 200 })
          }
          return new Response(JSON.stringify({ events: [] }), { status: 200 })
        }
        if (url.includes('/contacts/contact_test/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
        if (url.includes('/contacts/contact_test')) {
          return new Response(JSON.stringify({ contact: { id: 'contact_test', name: 'TEST Client', phone: '4045550199', email: 'test.client@example.com', tags: ['mister brush'], dnd: true } }), { status: 200 })
        }
        return new Response('{}', { status: 404 })
      })
      const boot = await store.bootstrap()
      const job = (boot.jobs as { id: string; source: string }[]).find((row) => row.id.startsWith('job_hl_'))
      assert.ok(job)
      assert.equal(job.source, 'mister_brush')
      const preview = await store.previewDocument(job.id, 'invoice')
      assert.match(preview.fileName, /^Invoice_TEST_Client_/)
      assert.equal(preview.dnd, true)
      assert.match(preview.message, /Hi TEST/)
      assert.equal(preview.sendArmed, false)
      assert.equal(calls.some((call) => call.includes('/conversations/messages')), false)

      await assert.rejects(() => store.sendCustomerDocument(job.id, { kind: 'invoice', confirmSend: 'SEND' }), /HIGHLEVEL_SEND/)
      process.env.HIGHLEVEL_SEND = '1'
      await assert.rejects(() => store.sendCustomerDocument(job.id, { kind: 'invoice' }), /Type SEND/)
      const sent = await store.sendCustomerDocument(job.id, { kind: 'invoice', confirmSend: 'SEND', message: 'Hi <First>, here is your invoice from Express Air Solutions with photos of the work. Questions? Call (470) 470-4078.' })
      // Owner rule (Dec 28, 2026): a customer with a phone and an email gets both.
      assert.equal(sent.sends.length, 2)
      assert.equal(sent.sends[0]?.channel, 'sms')
      assert.equal(sent.sends[1]?.channel, 'email')
      assert.equal(sent.sends[0]?.messageId, 'msg_1')
      assert.equal(sent.sends[0]?.status, 'pending')
      assert.ok(calls.some((call) => call.startsWith('POST') && call.includes('/conversations/messages')))
      assert.ok(calls.some((call) => call.includes('fromNumber') || call.includes('/conversations/messages')))
      await assert.rejects(() => store.sendCustomerDocument(job.id, { kind: 'invoice', confirmSend: 'SEND' }), /already sent/)
      const again = await store.sendCustomerDocument(job.id, { kind: 'invoice', confirmSend: 'SEND', resend: true })
      assert.equal(again.sends.length, 2)
      assert.equal(again.sends[0]?.channel, 'sms')
      assert.equal(again.sends[1]?.channel, 'email')
      const after = await store.bootstrap()
      const recorded = (after.documentSends as { messageId: string; status: string }[])
      assert.ok(recorded.some((row) => row.messageId === 'msg_1' && row.status === 'pending'))
      assert.equal(JSON.stringify(after).includes('enterprisescrowder'), false)
    } finally {
      globalThis.fetch = original
      restore(previous)
    }
  })

  test('a contact with no email is sent the invoice by text only', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'off'
    delete process.env.DATABASE_URL
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    process.env.HIGHLEVEL_SEND = '1'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-send-text-'))
    const store = new Store(path.join(dir, 'store.json'))
    const messages: { type?: string; fromNumber?: string; emailTo?: string }[] = []
    const notes: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/contacts/contact_text') && !url.includes('/notes') && !url.includes('/tags')) {
        return new Response(JSON.stringify({ contact: { id: 'contact_text', name: 'TEST Text', phone: '4045550188', email: '', tags: [] } }), { status: 200 })
      }
      if (url.includes('/medias/files')) return new Response(JSON.stringify({ files: [] }), { status: 200 })
      if (url.includes('/medias/folder')) return new Response(JSON.stringify({ id: 'folder_1' }), { status: 200 })
      if (url.includes('/medias/upload-file')) return new Response(JSON.stringify({ fileId: 'file_1', url: 'https://files.example/invoice.pdf' }), { status: 200 })
      if (url.includes('/notes')) {
        notes.push(String(init?.body ?? ''))
        return new Response(JSON.stringify({ note: { id: 'note_1' } }), { status: 201 })
      }
      if (url.includes('/conversations/messages')) {
        messages.push(JSON.parse(String(init?.body ?? '{}')) as { type?: string })
        return new Response(JSON.stringify({ messageId: 'msg_text', status: 'pending' }), { status: 201 })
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
            return new Response(JSON.stringify({ events: [{ id: 'appt_text', calendarId, contactId: 'contact_text', startTime: start, endTime: start, title: 'TEST Text' }] }), { status: 200 })
          }
          return new Response(JSON.stringify({ events: [] }), { status: 200 })
        }
        if (url.includes('/contacts/contact_text/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
        if (url.includes('/contacts/contact_text')) {
          return new Response(JSON.stringify({ contact: { id: 'contact_text', name: 'TEST Text', phone: '4045550188', email: '', tags: [] } }), { status: 200 })
        }
        return new Response('{}', { status: 404 })
      })
      const boot = await store.bootstrap()
      const job = (boot.jobs as { id: string }[]).find((row) => row.id.startsWith('job_hl_'))
      assert.ok(job)
      const sent = await store.sendCustomerDocument(job.id, { kind: 'invoice' })
      assert.equal(sent.sends.length, 1)
      assert.equal(sent.sends[0]?.channel, 'sms')
      assert.equal(messages.length, 1)
      assert.equal(messages[0]?.type, 'SMS')
      assert.equal(messages[0]?.fromNumber, '+14704704078')
      assert.equal(messages.some((row) => row.type === 'Email'), false)
      assert.match(notes.join('\n'), /by text/)
    } finally {
      globalThis.fetch = original
      restore(previous)
    }
  })
})
