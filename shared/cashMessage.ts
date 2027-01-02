import { payLinkAmount, payLinkFirstName } from './payLinkMessage.ts'

const BLOCKED_EMAIL = 'enterprisescrowder@gmail.com'

export function cashReceivedMessage(input: { customerName: string; amount: number }): string {
  const first = payLinkFirstName(input.customerName)
  const greeting = first ? `Hi ${first},` : 'Hi there,'
  const message = `${greeting} we received your cash payment of ${payLinkAmount(input.amount)} for today's service. Thank you for choosing Express Air Solutions! Questions? Call (470) 470-4078.`
  if (message.toLowerCase().includes(BLOCKED_EMAIL) || message.toLowerCase().includes('enterprisescrowder')) {
    throw new Error('Cash receipt cannot include that email.')
  }
  return message
}
