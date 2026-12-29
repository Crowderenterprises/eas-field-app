import { directionLinks, formatTime } from './format.ts'
import { techShortName } from './names.ts'
import type { JobStatus } from './types.ts'

const BLOCKED = 'enterprisescrowder'

export const ON_MY_WAY_EMAIL_SUBJECT = 'Your Express Air Solutions tech is on the way'

export type ShowUpChip = 'Scheduled' | 'On the way' | 'In progress' | 'Signed' | 'Paid'

export function personFirstName(name: string): string {
  return name.trim().split(/\s+/).find(Boolean) ?? ''
}

export function onMyWaySms(input: { customerName: string; techName: string; eta?: string }): string {
  const first = personFirstName(input.customerName)
  const greeting = first ? `Hi ${first},` : 'Hi there,'
  const tech = techShortName(input.techName, 'your technician')
  const eta = input.eta?.trim() ? ` I should arrive ${input.eta.trim()}.` : ''
  const message = `${greeting} this is ${tech} with Express Air Solutions. I'm on my way to you now.${eta} Questions? Call (470) 470-4078.`
  if (message.toLowerCase().includes(BLOCKED)) throw new Error('On my way text cannot include that email.')
  return message
}

export function onMyWayEmailHtml(message: string): string {
  const safe = message.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return `<div style="font-family:Arial,sans-serif;color:#1B354B;line-height:1.5"><p style="margin:0 0 8px;font-size:18px;font-weight:700">Express Air Solutions</p><p style="margin:0 0 16px;font-size:12px;letter-spacing:0.04em">CLEANER AIR. FASTER SERVICE.</p><p style="margin:0">${safe}</p></div>`
}

export function appointmentEta(start: string | undefined): string {
  const value = start?.trim() ?? ''
  return /^\d{2}:\d{2}$/.test(value) ? `around ${formatTime(value)}` : ''
}

export function phoneReady(phone: string | undefined): boolean {
  return (phone ?? '').replace(/\D/g, '').length >= 10
}

export function emailReady(email: string | undefined): boolean {
  const value = (email ?? '').trim().toLowerCase()
  return value.includes('@') && !value.includes(BLOCKED)
}

/** Why a customer message cannot go out. Empty when this channel can be attempted. */
export function customerMessageSkip(input: {
  sampleDataOn?: boolean
  customerTexts?: boolean
  customerLinked?: boolean
  phone?: string
  email?: string
  dnd?: boolean
  misterBrush?: boolean
  need: 'phone' | 'email' | 'phone-or-email'
}): string {
  if (input.misterBrush) return 'Mister Brush'
  if (input.dnd) return 'Do not disturb'
  if (input.sampleDataOn) return 'Sample data is on'
  if (input.customerTexts === false) return 'Texting is off'
  if (input.customerLinked === false) return 'Customer is not linked to the CRM'
  const phoneOk = phoneReady(input.phone)
  const emailOk = emailReady(input.email)
  if (input.need === 'phone' && !phoneOk) return 'No phone number'
  if (input.need === 'email' && !emailOk) return 'No email'
  if (input.need === 'phone-or-email' && !phoneOk && !emailOk) return 'No phone number or email'
  return ''
}

export function notSentLine(channel: 'text' | 'email', reason: string): string {
  const head = channel === 'text' ? 'Not texted' : 'Not emailed'
  return reason ? `${head}. ${reason}.` : `${head}.`
}

/** Viewer-safe On my way notice when no text went out. Techs never see Mister Brush details. */
export function onMyWayNotSentLabel(reason: string, isTech: boolean, fallback = ''): string {
  if (reason === 'Mister Brush') {
    return isTech ? 'Status updated' : 'No text sent (Mister Brush)'
  }
  return reason ? notSentLine('text', reason) : (fallback || 'Not texted')
}

export function smsSendAllowed(input: {
  sampleDataOn: boolean
  highlevelSend: boolean
  contactId: string
  phone: string
  dnd?: boolean
}): boolean {
  if (input.sampleDataOn || !input.highlevelSend || input.dnd) return false
  if (!input.contactId.trim()) return false
  return input.phone.replace(/\D/g, '').length >= 10
}

export function onMyWayAlreadyHandled(sentAt: string | null | undefined, resend: boolean): boolean {
  return Boolean(sentAt) && !resend
}

export function navigateLinks(address: string, userAgent: string, point?: { lat?: number | null; lng?: number | null }): { primary: string; google: string; apple: string; waze: string; appleDevice: boolean } {
  const q = encodeURIComponent(address)
  const links = directionLinks(address, point)
  const appleDevice = /iPhone|iPad|iPod/i.test(userAgent)
  return {
    primary: appleDevice ? `maps://?daddr=${q}` : links.google,
    google: links.google,
    apple: links.apple,
    waze: links.waze,
    appleDevice,
  }
}

export function showUpChip(input: { status: JobStatus; signed: boolean; paid: boolean }): ShowUpChip {
  if (input.paid) return 'Paid'
  if (input.signed) return 'Signed'
  if (input.status === 'started' || input.status === 'completed') return 'In progress'
  if (input.status === 'on_my_way') return 'On the way'
  return 'Scheduled'
}

export function visitNotes(...parts: Array<string | undefined | null>): string {
  const seen = new Set<string>()
  const notes: string[] = []
  for (const part of parts) {
    const text = part?.trim() ?? ''
    if (!text || seen.has(text.toLowerCase())) continue
    seen.add(text.toLowerCase())
    notes.push(text)
  }
  return notes.join(' · ')
}

export function phoneLink(phone: string, kind: 'tel' | 'sms'): string {
  const raw = phone.trim()
  const digits = raw.replace(/\D/g, '')
  if (!digits) return ''
  if (raw.startsWith('+')) return `${kind}:+${digits}`
  if (digits.length === 10) return `${kind}:+1${digits}`
  if (digits.length === 11 && digits.startsWith('1')) return `${kind}:+${digits}`
  return `${kind}:${digits}`
}

export function textSentLabel(iso: string): string {
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso))
  return `Text sent ✓ (${time})`
}
