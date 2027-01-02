import { ZELLE } from './brand.ts'
import { payLinkAmount, payLinkFirstName } from './payLinkMessage.ts'
import { tapReference } from './tapPay.ts'

const BLOCKED_EMAIL = 'enterprisescrowder@gmail.com'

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

function guard(message: string): string {
  if (message.toLowerCase().includes(BLOCKED_EMAIL) || message.toLowerCase().includes('enterprisescrowder')) {
    throw new Error('Zelle text cannot include that email.')
  }
  return message
}

export function zelleSteps(input: {
  amount: number
  jobId: string
  jobNumber?: number | null
  zelleTag?: string
  zelleName?: string
}): string[] {
  return [
    '1. Open your bank app and choose Zelle.',
    `2. Send to: ${zelleTag(input.zelleTag)}`,
    `3. Check the name says ${zellePayee(input.zelleName)}.`,
    `4. Amount: ${payLinkAmount(input.amount)}`,
    `5. Memo: ${tapReference(input.jobId, input.jobNumber)}`,
  ]
}

export function zelleSendMessage(input: {
  customerName: string
  amount: number
  jobId: string
  jobNumber?: number | null
  zelleTag?: string
  zelleName?: string
}): string {
  const first = payLinkFirstName(input.customerName)
  const greeting = first ? `Hi ${first},` : 'Hi there,'
  return guard([
    greeting,
    ...zelleSteps(input),
    'Or scan this QR code in your bank app.',
    'Questions? Call (470) 470-4078.',
  ].join('\n'))
}

export function zelleReceivedMessage(input: { customerName: string; amount: number }): string {
  const first = payLinkFirstName(input.customerName)
  const greeting = first ? `Hi ${first},` : 'Hi there,'
  return guard(`${greeting} we received your Zelle payment of ${payLinkAmount(input.amount)}. Thank you for choosing Express Air Solutions! Questions? Call (470) 470-4078.`)
}

export function zelleQrUrl(origin: string): string {
  return `${origin.replace(/\/$/, '')}/zelle-qr.png`
}
