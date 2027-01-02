/**
 * Manual HighLevel write check. Not part of npm test.
 * Requires HIGHLEVEL_TOKEN, HIGHLEVEL_LOCATION_ID, and HIGHLEVEL_SEND=1.
 * Writes only to one contact whose name starts with TEST.
 * Customer SMS/email is sent only when --allow-send is passed, and only to that TEST contact.
 */
import { buildPdf } from '../server/pilotPdf.ts'
import { fileContactDocument, type WriteLog } from '../server/highlevelFiles.ts'
import { BUSINESS_FROM_NUMBER, DEFAULT_DOCUMENT_MESSAGE, fillDocumentMessage } from '../server/highlevelSend.ts'
import { BRAND } from '../shared/brand.ts'

const API = 'https://services.leadconnectorhq.com'

function required(name: string) {
  const value = process.env[name]?.trim() ?? ''
  if (!value) throw new Error(`${name} is required.`)
  return value
}

async function main() {
  if (process.env.HIGHLEVEL_SEND !== '1') throw new Error('HIGHLEVEL_SEND=1 is required. Nothing was written.')
  const token = required('HIGHLEVEL_TOKEN')
  const location = required('HIGHLEVEL_LOCATION_ID')
  const allowSend = process.argv.includes('--allow-send')
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json', Version: '2021-07-28' }
  const search = await fetch(`${API}/contacts/?locationId=${encodeURIComponent(location)}&query=TEST&limit=20`, { headers })
  if (!search.ok) throw new Error(`Contact search failed: ${search.status}`)
  const body = await search.json() as { contacts?: { id?: string; name?: string; firstName?: string; phone?: string; email?: string }[] }
  const contact = (body.contacts ?? []).find((row) => String(row.name || row.firstName || '').startsWith('TEST'))
  if (!contact?.id) throw new Error('No contact whose name starts with TEST. Nothing was written.')
  const name = String(contact.name || contact.firstName)
  if (!name.startsWith('TEST')) throw new Error('Refusing to write a contact that does not start with TEST.')

  const log: WriteLog[] = []
  const pdf = buildPdf(['TEST invoice', name, 'UNPAID'], [])
  const filed = await fileContactDocument({
    contactId: contact.id,
    clientName: name,
    fileName: `Invoice_TEST_Contact_TEST.pdf`,
    bytes: pdf,
    contentType: 'application/pdf',
  }, process.env, fetch, log)

  const tag = await fetch(`${API}/contacts/${encodeURIComponent(contact.id)}/tags`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ tags: ['job-completed'] }),
  })
  log.push({ step: 'tags', ok: tag.ok, detail: `job-completed ${tag.status}` })

  const note = await fetch(`${API}/contacts/${encodeURIComponent(contact.id)}/notes`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'EAS write test', body: 'TEST contact write check. No customer message unless --allow-send.' }),
  })
  log.push({ step: 'note', ok: note.ok, detail: String(note.status) })

  if (allowSend) {
    if (!name.startsWith('TEST')) throw new Error('Send is limited to a TEST contact.')
    const message = fillDocumentMessage(DEFAULT_DOCUMENT_MESSAGE, name, 'invoice')
    const attachment = filed?.mediaUrl
    if (!attachment) throw new Error('PDF link missing. Message was not sent.')
    if (contact.phone) {
      const sms = await fetch(`${API}/conversations/messages`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'SMS', contactId: contact.id, message, attachments: [attachment], fromNumber: BUSINESS_FROM_NUMBER, toNumber: contact.phone }),
      })
      const smsBody = await sms.json().catch(() => ({})) as { messageId?: string; status?: string }
      log.push({ step: 'sms', ok: sms.ok, detail: `${smsBody.messageId ?? ''} ${smsBody.status ?? sms.status}` })
    }
    if (contact.email && !contact.email.toLowerCase().includes('enterprisescrowder')) {
      const email = await fetch(`${API}/conversations/messages`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'Email', contactId: contact.id, emailFrom: BRAND.email, emailTo: contact.email, subject: 'TEST invoice', html: `<p>${message}</p>`, attachments: [attachment] }),
      })
      const emailBody = await email.json().catch(() => ({})) as { messageId?: string; status?: string }
      log.push({ step: 'email', ok: email.ok, detail: `${emailBody.messageId ?? ''} ${emailBody.status ?? email.status}` })
    }
  } else {
    log.push({ step: 'send', ok: true, detail: 'Skipped. Pass --allow-send to message the TEST contact.' })
  }

  console.log(`TEST contact ${name} (${contact.id})`)
  for (const row of log) console.log(`${row.ok ? 'ok' : 'fail'} ${row.step}: ${row.detail}`)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
