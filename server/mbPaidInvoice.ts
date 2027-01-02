import { BRAND } from '../shared/brand.ts'
import type { Job, Payment, StoreData } from '../shared/types.ts'

/**
 * Owner decision (Dec 30, 2026): Mister Brush customers also get our invoice automatically
 * after paying through Stripe, by text and email. Their HighLevel contact has DND on, so the
 * send turns DND off for that one contact, sends, and puts DND and the tags back exactly.
 * Only this paid invoice is allowed; every other Mister Brush customer message stays blocked.
 */

const API = 'https://services.leadconnectorhq.com'
const FROM_NUMBER = '+14704704078'
const STRIPE_METHODS = new Set(['card', 'apple_pay', 'google_pay', 'klarna', 'affirm', 'amazon_pay', 'tap_to_pay', 'link'])

export type DndSetting = { status?: string; message?: string; code?: string }
export type ContactSnapshot = {
  phone: string
  email: string
  tags: string[]
  dnd: boolean
  dndSettings: Record<string, DndSetting> | undefined
}

export type MbInvoiceResult = {
  status: 'sent' | 'skipped' | 'failed'
  detail: string
  texted?: boolean
  emailed?: boolean
  smsMessageId?: string
  smsStatus?: string
  emailStatus?: string
  emailMessageId?: string
  dndRestored?: boolean
  before?: { dnd: boolean; dndSettings: unknown; tags: string[] }
  after?: { dnd: boolean; dndSettings: unknown; tags: string[] }
}

export function isStripePaidMethod(method: string) {
  return STRIPE_METHODS.has(method)
}

export function headers(token: string) {
  return { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' }
}

function sameTags(a: string[], b: string[]) {
  const norm = (list: string[]) => [...list].map((tag) => tag.trim().toLowerCase()).sort()
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b))
}

export function activeChannels(settings: Record<string, DndSetting> | undefined) {
  return Object.entries(settings ?? {}).filter(([, value]) => value?.status === 'active').map(([key]) => key).sort()
}

function sameDnd(a: ContactSnapshot, b: ContactSnapshot) {
  return a.dnd === b.dnd && JSON.stringify(activeChannels(a.dndSettings)) === JSON.stringify(activeChannels(b.dndSettings))
}

export async function readContact(fetchImpl: typeof fetch, token: string, contactId: string): Promise<ContactSnapshot | null> {
  try {
    const res = await fetchImpl(`${API}/contacts/${encodeURIComponent(contactId)}`, { headers: headers(token), signal: AbortSignal.timeout(15000) })
    if (!res.ok) return null
    const body = await res.json().catch(() => ({})) as { contact?: Record<string, unknown> } & Record<string, unknown>
    const c = (body.contact ?? body) as { phone?: string; email?: string; tags?: unknown; dnd?: boolean; dndSettings?: Record<string, DndSetting> }
    return {
      phone: typeof c.phone === 'string' ? c.phone.trim() : '',
      email: typeof c.email === 'string' ? c.email.trim() : '',
      tags: Array.isArray(c.tags) ? c.tags.map(String) : [],
      dnd: c.dnd === true,
      dndSettings: c.dndSettings && typeof c.dndSettings === 'object' ? c.dndSettings : undefined,
    }
  } catch {
    return null
  }
}

export async function putContact(fetchImpl: typeof fetch, token: string, contactId: string, body: Record<string, unknown>) {
  try {
    const res = await fetchImpl(`${API}/contacts/${encodeURIComponent(contactId)}`, {
      method: 'PUT', headers: headers(token), body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
    })
    return res.ok
  } catch {
    return false
  }
}

async function setTags(fetchImpl: typeof fetch, token: string, contactId: string, tags: string[], method: 'POST' | 'DELETE') {
  if (!tags.length) return true
  try {
    const res = await fetchImpl(`${API}/contacts/${encodeURIComponent(contactId)}/tags`, {
      method, headers: headers(token), body: JSON.stringify({ tags }), signal: AbortSignal.timeout(15000),
    })
    return res.ok
  } catch {
    return false
  }
}

/** Puts DND, the per-channel DND settings and the tags back exactly as they were, and checks it. */
export async function restoreContact(fetchImpl: typeof fetch, token: string, contactId: string, before: ContactSnapshot) {
  let last: ContactSnapshot | null = null
  for (let attempt = 0; attempt < 3; attempt++) {
    const body: Record<string, unknown> = { dnd: before.dnd }
    if (before.dndSettings) {
      const settings: Record<string, DndSetting> = {}
      for (const [channel, value] of Object.entries(before.dndSettings)) {
        settings[channel] = { status: value?.status ?? 'inactive', ...(value?.message ? { message: value.message } : {}), ...(value?.code ? { code: value.code } : {}) }
      }
      body.dndSettings = settings
    }
    await putContact(fetchImpl, token, contactId, body)
    const now = await readContact(fetchImpl, token, contactId)
    if (now) {
      const missing = before.tags.filter((tag) => !now.tags.some((t) => t.trim().toLowerCase() === tag.trim().toLowerCase()))
      const extra = now.tags.filter((tag) => !before.tags.some((t) => t.trim().toLowerCase() === tag.trim().toLowerCase()))
      if (missing.length) await setTags(fetchImpl, token, contactId, missing, 'POST')
      if (extra.length) await setTags(fetchImpl, token, contactId, extra, 'DELETE')
    }
    last = await readContact(fetchImpl, token, contactId)
    if (last && sameDnd(before, last) && sameTags(before.tags, last.tags)) return { ok: true, after: last }
  }
  return { ok: false, after: last }
}

export async function postMessage(fetchImpl: typeof fetch, token: string, body: Record<string, unknown>) {
  try {
    const res = await fetchImpl(`${API}/conversations/messages`, {
      method: 'POST', headers: headers(token), body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
    })
    const payload = await res.json().catch(() => ({})) as { messageId?: string; message?: unknown; error?: unknown }
    const error = res.ok ? '' : `${res.status} ${String(Array.isArray(payload.message) ? payload.message.join('; ') : payload.message ?? payload.error ?? '')}`.trim().slice(0, 200)
    return { ok: res.ok, messageId: payload.messageId ?? '', error }
  } catch {
    return { ok: false, messageId: '', error: 'network error' }
  }
}

export async function addNote(fetchImpl: typeof fetch, token: string, contactId: string, body: string) {
  try {
    await fetchImpl(`${API}/contacts/${encodeURIComponent(contactId)}/notes`, {
      method: 'POST', headers: headers(token), body: JSON.stringify({ body }), signal: AbortSignal.timeout(15000),
    })
  } catch { /* the app activity still records the send */ }
}


/**
 * HighLevel accepts the message, then checks DND when it actually sends it a moment later.
 * Wait until each message leaves "pending" so DND is not turned back on before it goes out.
 */
export async function waitForDelivery(fetchImpl: typeof fetch, token: string, messageId: string, tries = 15, gapMs = 1000) {
  if (!messageId) return 'unknown'
  let status = 'pending'
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetchImpl(`${API}/conversations/messages/${encodeURIComponent(messageId)}`, { headers: headers(token), signal: AbortSignal.timeout(10000) })
      if (res.status === 404 || res.status === 401 || res.status === 403) return 'unknown'
      if (res.ok) {
        const body = await res.json().catch(() => ({})) as { message?: { status?: string }; status?: string }
        status = String(body.message?.status ?? body.status ?? status)
        if (status && status !== 'pending' && status !== 'queued') return status
      }
    } catch { /* try again */ }
    await new Promise((resolve) => setTimeout(resolve, gapMs))
  }
  return status
}

export async function messageError(fetchImpl: typeof fetch, token: string, messageId: string) {
  try {
    const res = await fetchImpl(`${API}/conversations/messages/${encodeURIComponent(messageId)}`, { headers: headers(token), signal: AbortSignal.timeout(10000) })
    const body = await res.json().catch(() => ({})) as { message?: { meta?: { error?: string }; error?: string }; meta?: { error?: string }; error?: string }
    return String(body.message?.meta?.error ?? body.message?.error ?? body.meta?.error ?? body.error ?? '')
  } catch {
    return ''
  }
}

export function paidInvoiceMessage(customerName: string, payment: Payment) {
  const first = customerName.trim().split(/\s+/)[0] || ''
  const paidTotal = Math.round((payment.amount + (payment.tip || 0) + Math.max(0, payment.surcharge - (payment.surchargeRefunded ?? 0))) * 100) / 100
  return `${first ? `Hi ${first},` : 'Hi there,'} we received your card payment of $${paidTotal.toFixed(2)}. Thank you for choosing Express Air Solutions! Questions? Call (470) 470-4078.`
}

/**
 * Sends the paid invoice (the same receipt direct customers get) for one succeeded Stripe payment
 * on a Mister Brush job. The caller claims the payment first so it is never sent twice.
 */
export async function sendMisterBrushPaidInvoice(input: {
  data: StoreData
  job: Job
  payment: Payment
  env?: NodeJS.ProcessEnv
  fetchImpl?: typeof fetch
}): Promise<MbInvoiceResult> {
  const env = input.env ?? process.env
  const fetchImpl = input.fetchImpl ?? globalThis.fetch
  const { data, job, payment } = input
  if (job.source !== 'mister_brush' && !job.payOnlyMisterBrush) return { status: 'skipped', detail: 'Not a Mister Brush job.' }
  if (payment.status !== 'succeeded') return { status: 'skipped', detail: 'Payment did not succeed.' }
  if (!isStripePaidMethod(payment.method)) return { status: 'skipped', detail: 'Not a Stripe payment, so no invoice is sent.' }
  if ((env.SAMPLE_DATA ?? 'on').trim().toLowerCase() !== 'off' || !(env.HIGHLEVEL_TOKEN?.trim() && env.HIGHLEVEL_SEND === '1')) {
    return { status: 'skipped', detail: 'Sending is off.' }
  }
  const customer = data.customers.find((entry) => entry.id === job.customerId)
  if (!customer) return { status: 'failed', detail: 'Customer not found.' }
  const contactId = data.crmLinks?.find((entry) => entry.kind === 'contact' && entry.localId === job.customerId)?.remoteId ?? ''
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  if (!contactId) return { status: 'failed', detail: 'Customer is not linked to the CRM.' }
  const before = await readContact(fetchImpl, token, contactId)
  if (!before) return { status: 'failed', detail: 'Could not read the CRM contact, so nothing was sent.' }
  const phone = before.phone || customer.phone?.trim() || ''
  const email = before.email || customer.email?.trim() || ''
  const canText = phone.replace(/\D/g, '').length >= 10
  const canEmail = email.includes('@') && !email.toLowerCase().includes('enterprisescrowder')
  if (!canText && !canEmail) return { status: 'failed', detail: 'No phone number or email.' }

  const needsLift = before.dnd || activeChannels(before.dndSettings).length > 0
  if (needsLift) {
    // HighLevel keeps each channel's DND on when only the main dnd flag is cleared
    // ("Cannot send message as DND is active for SMS"), so clear the channel settings too.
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
      return { status: 'failed', detail: `Could not turn DND off for the invoice send. Nothing was sent. DND restore ${restored.ok ? 'verified' : 'FAILED'}.`, dndRestored: restored.ok }
    }
  }

  const message = paidInvoiceMessage(customer.name, payment)
  let sms = { ok: false, messageId: '', error: '' }
  let mail = { ok: false, messageId: '', error: '' }
  try {
    if (canText) sms = await postMessage(fetchImpl, token, { type: 'SMS', contactId, message, fromNumber: FROM_NUMBER, toNumber: phone })
    if (canEmail) {
      mail = await postMessage(fetchImpl, token, {
        type: 'Email', contactId, emailFrom: BRAND.email, emailTo: email, subject: 'Your Express Air Solutions receipt', html: `<p>${message}</p>`,
      })
    }
  } catch { /* reported below as failed channels */ }
  // Keep DND off until HighLevel has actually sent each message.
  const smsStatus = sms.ok ? await waitForDelivery(fetchImpl, token, sms.messageId) : ''
  const mailStatus = mail.ok ? await waitForDelivery(fetchImpl, token, mail.messageId) : ''
  if (sms.ok && smsStatus === 'failed') { sms = { ...sms, ok: false, error: `delivery failed: ${await messageError(fetchImpl, token, sms.messageId) || 'failed'}` } }
  if (mail.ok && mailStatus === 'failed') { mail = { ...mail, ok: false, error: `delivery failed: ${await messageError(fetchImpl, token, mail.messageId) || 'failed'}` } }
  const restored = needsLift ? await restoreContact(fetchImpl, token, contactId, before) : { ok: true, after: await readContact(fetchImpl, token, contactId) }
  if (!restored.ok) {
    console.error(`DND RESTORE FAILED for Mister Brush contact ${contactId} (job ${job.id}). Check DND and tags in HighLevel now. Expected dnd=${before.dnd} tags=${JSON.stringify(before.tags)}`)
  }
  const channels = [canText ? (sms.ok ? 'text' : 'text failed') : '', canEmail ? (mail.ok ? 'email' : 'email failed') : ''].filter(Boolean)
  const anySent = sms.ok || mail.ok
  const errors = [canText && !sms.ok && sms.error ? `text: ${sms.error}` : '', canEmail && !mail.ok && mail.error ? `email: ${mail.error}` : ''].filter(Boolean)
  if (errors.length) console.error(`Mister Brush paid invoice send problem for job ${job.id}: ${errors.join(' | ')}`)
  await addNote(fetchImpl, token, contactId, `EAS job ${job.id}: paid invoice for Stripe payment ${payment.reference} ${anySent ? `sent by ${channels.join(' and ')}` : 'could not be sent'} (Mister Brush, owner-approved invoice only). DND ${restored.ok ? 'restored as before' : 'RESTORE FAILED - check DND and tags'}.`)
  return {
    status: anySent ? 'sent' : 'failed',
    detail: `Paid invoice ${channels.join(' and ') || 'not sent'}.${errors.length ? ` (${errors.join('; ')})` : ''} DND ${restored.ok ? 'restored' : 'RESTORE FAILED'}.`,
    texted: sms.ok,
    emailed: mail.ok,
    smsMessageId: sms.messageId,
    smsStatus,
    emailStatus: mailStatus,
    emailMessageId: mail.messageId,
    dndRestored: restored.ok,
    before: { dnd: before.dnd, dndSettings: before.dndSettings, tags: before.tags },
    after: restored.after ? { dnd: restored.after.dnd, dndSettings: restored.after.dndSettings, tags: restored.after.tags } : undefined,
  }
}
