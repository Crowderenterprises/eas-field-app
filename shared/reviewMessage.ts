import { REVIEW_URL } from './brand.ts'
import { payLinkFirstName } from './payLinkMessage.ts'

const BLOCKED_EMAIL = 'enterprisescrowder@gmail.com'

export const REVIEW_EMAIL_SUBJECT = 'How did we do?'

export function reviewRequestMessage(customerName: string): string {
  const first = payLinkFirstName(customerName)
  const greeting = first ? `Hi ${first},` : 'Hi there,'
  const message = `${greeting} thank you for choosing Express Air Solutions! If you were happy with our work, would you leave us a quick Google review? ${REVIEW_URL} It really helps our small business.`
  if (message.toLowerCase().includes(BLOCKED_EMAIL) || message.toLowerCase().includes('enterprisescrowder')) {
    throw new Error('Review text cannot include that email.')
  }
  return message
}

export function reviewPhoneOk(phone: string | undefined): boolean {
  return (phone ?? '').replace(/\D/g, '').length >= 10
}

export function reviewEmailOk(email: string | undefined): boolean {
  const value = (email ?? '').trim().toLowerCase()
  return value.includes('@') && !value.includes('enterprisescrowder')
}

export function reviewIsBlocked(input: { misterBrush?: boolean; dnd?: boolean; tags?: string[] }): boolean {
  if (input.misterBrush || input.dnd) return true
  return (input.tags ?? []).some((tag) => tag.trim().toLowerCase() === 'mister brush')
}

export function reviewRequestPlan(input: {
  customerName: string
  phone?: string
  email?: string
  misterBrush?: boolean
  dnd?: boolean
  tags?: string[]
}): {
  message: string
  subject: string
  sms: boolean
  email: boolean
  skip: 'dnd' | 'neither' | null
  channelsLabel: string
} {
  const message = reviewRequestMessage(input.customerName)
  if (reviewIsBlocked(input)) {
    return { message, subject: REVIEW_EMAIL_SUBJECT, sms: false, email: false, skip: 'dnd', channelsLabel: '' }
  }
  const sms = reviewPhoneOk(input.phone)
  const email = reviewEmailOk(input.email)
  const channelsLabel = sms && email ? 'text and email' : sms ? 'text' : email ? 'email' : ''
  return {
    message,
    subject: REVIEW_EMAIL_SUBJECT,
    sms,
    email,
    skip: sms || email ? null : 'neither',
    channelsLabel,
  }
}
