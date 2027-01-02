import { BRAND } from '../shared/brand.ts'
import {
  activeChannels,
  addNote,
  messageError,
  postMessage,
  putContact,
  readContact,
  restoreContact,
  waitForDelivery,
} from './mbPaidInvoice.ts'

/**
 * Owner approval (Dec 30, 2026, 4:02 PM ET): "Yes, automatically text a pay link once to everyone
 * who signs an estimate, including future-work estimates." Sent by text and email when both exist,
 * from (470) 470-4078 and support@expressairsolutions.com. Mister Brush / DND contacts are included:
 * DND is lifted for this one send and put back exactly, like the Mister Brush paid invoice.
 */

const API = 'https://services.leadconnectorhq.com'
const FROM_NUMBER = '+14704704078'

export type AutoPayLinkRecord = {
  key: string
  jobId: string
  estimateNumber: string
  status: 'claimed' | 'sent' | 'skipped' | 'failed' | 'baseline'
  detail: string
  claimedAt: string
  finishedAt?: string
  texted?: boolean
  emailed?: boolean
  dndRestored?: boolean
  attempts?: number
}

export type AutoPayLinkState = {
  since?: string
  records?: Record<string, AutoPayLinkRecord>
  /** Remote estimates already checked and settled (pay-only created, ignored, or before cutoff). */
  seenRemote?: Record<string, string>
}

export function signedPayLinkMessage(customerName: string, url: string) {
  const first = customerName.trim().split(/\s+/)[0] || ''
  return `${first ? `Hi ${first},` : 'Hi there,'} thanks for signing your Express Air Solutions estimate! You can pay securely here: ${url}. Questions? Call (470) 470-4078.`
}

export const SIGNED_PAY_LINK_EMAIL_SUBJECT = 'Your Express Air Solutions payment link'

export function signedPayLinkEmailHtml(customerName: string, url: string) {
  const first = customerName.trim().split(/\s+/)[0] || ''
  const safeUrl = url.replace(/"/g, '%22')
  return `<p>${first ? `Hi ${escapeHtml(first)},` : 'Hi there,'} thanks for signing your Express Air Solutions estimate!</p><p>You can pay securely here: <a href="${safeUrl}">${escapeHtml(url)}</a></p><p>Questions? Call (470) 470-4078.</p>`
}

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export type AutoPaySendResult = {
  status: 'sent' | 'skipped' | 'failed'
  detail: string
  texted: boolean
  emailed: boolean
  dndRestored?: boolean
  contactId: string
}

export function autoPayLinkSendingOn(env: NodeJS.ProcessEnv = process.env) {
  return (env.SAMPLE_DATA ?? 'on').trim().toLowerCase() === 'off' && Boolean(env.HIGHLEVEL_TOKEN?.trim()) && env.HIGHLEVEL_SEND === '1'
}

export async function sendSignedPayLink(input: {
  jobId: string
  customerName: string
  contactId: string
  phone: string
  email: string
  url: string
  env?: NodeJS.ProcessEnv
  fetchImpl?: typeof fetch
}): Promise<AutoPaySendResult> {
  const env = input.env ?? process.env
  const fetchImpl = input.fetchImpl ?? globalThis.fetch
  const none = { texted: false, emailed: false, contactId: input.contactId }
  if (!autoPayLinkSendingOn(env)) return { status: 'skipped', detail: 'Sending is off.', ...none }
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  let contactId = input.contactId
  let before = contactId ? await readContact(fetchImpl, token, contactId) : null
  if (!before && (input.phone || input.email)) {
    // Look the contact up by phone or email when the app has no CRM link yet.
    const query = input.phone ? `number=${encodeURIComponent(input.phone)}` : `email=${encodeURIComponent(input.email)}`
    try {
      const res = await fetchImpl(`${API}/contacts/search/duplicate?${query}&locationId=${encodeURIComponent(env.HIGHLEVEL_LOCATION_ID ?? '')}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', Version: '2021-07-28' }, signal: AbortSignal.timeout(15000),
      })
      const body = res.ok ? await res.json().catch(() => ({})) as { contact?: { id?: string } } : {}
      if (body.contact?.id) {
        contactId = body.contact.id
        before = await readContact(fetchImpl, token, contactId)
      }
    } catch { /* reported below */ }
  }
  if (!contactId || !before) return { status: 'failed', detail: 'Could not read the CRM contact, so nothing was sent.', ...none, contactId }

  const phone = before.phone || input.phone.trim()
  const email = before.email || input.email.trim()
  const canText = phone.replace(/\D/g, '').length >= 10
  const canEmail = email.includes('@') && !email.toLowerCase().includes('enterprisescrowder')
  if (!canText && !canEmail) return { status: 'failed', detail: 'No phone number or email.', ...none, contactId }

  const needsLift = before.dnd || activeChannels(before.dndSettings).length > 0
  if (needsLift) {
    const channels = Object.keys(before.dndSettings ?? {})
    for (const channel of ['SMS', 'Email']) if (!channels.includes(channel)) channels.push(channel)
    const lifted = await putContact(fetchImpl, token, contactId, {
      dnd: false,
      dndSettings: Object.fromEntries(channels.map((channel) => [channel, { status: 'inactive' }])),
    })
    const check = await readContact(fetchImpl, token, contactId)
    const stillBlocked = Boolean(check && ((canText && check.dndSettings?.SMS?.status === 'active') || (canEmail && check.dndSettings?.Email?.status === 'active')))
    if (!lifted || !check || check.dnd || stillBlocked) {
      const restored = await restoreContact(fetchImpl, token, contactId, before)
      return { status: 'failed', detail: `Could not turn DND off for the pay link. Nothing was sent. DND restore ${restored.ok ? 'verified' : 'FAILED'}.`, ...none, contactId, dndRestored: restored.ok }
    }
  }

  const message = signedPayLinkMessage(input.customerName, input.url)
  let sms = { ok: false, messageId: '', error: '' }
  let mail = { ok: false, messageId: '', error: '' }
  if (canText) sms = await postMessage(fetchImpl, token, { type: 'SMS', contactId, message, fromNumber: FROM_NUMBER, toNumber: phone })
  if (canEmail) {
    mail = await postMessage(fetchImpl, token, {
      type: 'Email', contactId, emailFrom: BRAND.email, emailTo: email, subject: SIGNED_PAY_LINK_EMAIL_SUBJECT, html: signedPayLinkEmailHtml(input.customerName, input.url),
    })
  }
  const smsStatus = sms.ok ? await waitForDelivery(fetchImpl, token, sms.messageId) : ''
  const mailStatus = mail.ok ? await waitForDelivery(fetchImpl, token, mail.messageId) : ''
  if (sms.ok && smsStatus === 'failed') sms = { ...sms, ok: false, error: `delivery failed: ${await messageError(fetchImpl, token, sms.messageId) || 'failed'}` }
  if (mail.ok && mailStatus === 'failed') mail = { ...mail, ok: false, error: `delivery failed: ${await messageError(fetchImpl, token, mail.messageId) || 'failed'}` }
  const restored = needsLift ? await restoreContact(fetchImpl, token, contactId, before) : { ok: true }
  if (!restored.ok) console.error(`DND RESTORE FAILED after auto pay link for contact ${contactId} (job ${input.jobId}). Check DND and tags in HighLevel.`)
  const channels = [canText ? (sms.ok ? 'text' : 'text failed') : '', canEmail ? (mail.ok ? 'email' : 'email failed') : ''].filter(Boolean)
  const errors = [canText && !sms.ok && sms.error ? `text: ${sms.error}` : '', canEmail && !mail.ok && mail.error ? `email: ${mail.error}` : ''].filter(Boolean)
  const anySent = sms.ok || mail.ok
  const dndNote = needsLift ? ` DND ${restored.ok ? 'restored as before' : 'RESTORE FAILED - check DND and tags'}.` : ''
  await addNote(fetchImpl, token, contactId, `EAS job ${input.jobId}: pay link after signing ${anySent ? `sent automatically by ${channels.join(' and ')}` : 'could not be sent'}. ${input.url}${dndNote}${errors.length ? ` (${errors.join('; ')})` : ''}`)
  return {
    status: anySent ? 'sent' : 'failed',
    detail: `Pay link after signing ${channels.join(' and ') || 'not sent'}.${errors.length ? ` (${errors.join('; ')})` : ''}${needsLift ? ` DND ${restored.ok ? 'restored' : 'RESTORE FAILED'}.` : ''}`,
    texted: sms.ok,
    emailed: mail.ok,
    contactId,
    ...(needsLift ? { dndRestored: restored.ok } : {}),
  }
}

/** Reads one CRM contact (tags, DND) for deciding how a pay-only record behaves. */
export async function readCrmContact(contactId: string, env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = globalThis.fetch) {
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  if (!token || !contactId) return null
  return readContact(fetchImpl, token, contactId)
}
