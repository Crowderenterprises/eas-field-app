import type { JobStatus } from './types.ts'

const BLOCKED = 'enterprisescrowder'

export type ShowUpChip = 'Scheduled' | 'On the way' | 'In progress' | 'Signed' | 'Paid'

export function personFirstName(name: string): string {
  return name.trim().split(/\s+/).find(Boolean) ?? ''
}

export function onMyWaySms(input: { customerName: string; techName: string }): string {
  const first = personFirstName(input.customerName)
  const greeting = first ? `Hi ${first},` : 'Hi there,'
  const tech = personFirstName(input.techName) || 'your technician'
  const message = `${greeting} this is ${tech} with Express Air Solutions. I'm on my way to you now. Questions? Call (470) 470-4078.`
  if (message.toLowerCase().includes(BLOCKED)) throw new Error('On my way text cannot include that email.')
  return message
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

export function navigateLinks(address: string, userAgent: string): { primary: string; google: string; apple: boolean } {
  const q = encodeURIComponent(address)
  const google = `https://www.google.com/maps/dir/?api=1&destination=${q}`
  const apple = /iPhone|iPad|iPod/i.test(userAgent)
  return {
    primary: apple ? `maps://?daddr=${q}` : google,
    google,
    apple,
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
  const digits = phone.replace(/[^\d+]/g, '')
  return digits ? `${kind}:${digits}` : ''
}

export function textSentLabel(iso: string): string {
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso))
  return `Text sent ✓ (${time})`
}
