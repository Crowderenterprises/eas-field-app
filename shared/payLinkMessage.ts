import { ZELLE } from './brand.ts'
import { tapReference } from './tapPay.ts'

const BLOCKED_EMAIL = 'enterprisescrowder@gmail.com'

export function payLinkFirstName(customerName: string): string {
  return customerName.trim().split(/\s+/).find(Boolean) ?? ''
}

export function payLinkAmount(amount: number): string {
  const value = Number.isFinite(amount) ? amount : 0
  return `$${value.toFixed(2)}`
}

function zelleTag(value: string | undefined): string {
  const tag = value?.trim() ?? ''
  if (!tag || tag.includes('@') || tag.toLowerCase().includes('enterprisescrowder')) return ZELLE.tag
  return tag
}

function zellePayee(value: string | undefined): string {
  const name = value?.trim() ?? ''
  if (!name || name.toLowerCase().includes('enterprisescrowder')) return ZELLE.name
  return name
}

export function payLinkSms(input: {
  customerName: string
  amount: number
  url: string
  jobId: string
  jobNumber?: number | null
  zelleTag?: string
  zelleName?: string
}): string {
  const first = payLinkFirstName(input.customerName)
  const greeting = first ? `Hi ${first},` : 'Hi there,'
  const message = [
    `${greeting} thanks for choosing Express Air Solutions! Your total is ${payLinkAmount(input.amount)}. Pay by card, Apple Pay, Google Pay or Affirm/Klarna here: ${input.url}`,
    `Prefer Zelle? Send to ${zelleTag(input.zelleTag)} (${zellePayee(input.zelleName)}) and put ${tapReference(input.jobId, input.jobNumber)} in the memo.`,
    'Questions? Call (470) 470-4078.',
  ].join('\n')
  if (message.toLowerCase().includes(BLOCKED_EMAIL) || message.toLowerCase().includes('enterprisescrowder')) {
    throw new Error('Pay link text cannot include that email.')
  }
  return message
}
