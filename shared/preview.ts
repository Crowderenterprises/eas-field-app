import { SURCHARGE_DISCLOSURE } from './billing.ts'
import { BRAND } from './brand.ts'
import { money } from './format.ts'
import { payLinkSms } from './payLinkMessage.ts'

export function buildPreviews(amount: number, url: string, disclosureVisible = false, payLink?: {
  customerName: string
  jobId: string
  jobNumber?: number | null
  zelleTag?: string
  zelleName?: string
}): {
  sms: string
  emailFrom: string
  emailSubject: string
  emailBody: string
} {
  const notice = disclosureVisible ? SURCHARGE_DISCLOSURE : ''
  const sms = payLink
    ? payLinkSms({ customerName: payLink.customerName, amount, url, jobId: payLink.jobId, jobNumber: payLink.jobNumber, zelleTag: payLink.zelleTag, zelleName: payLink.zelleName })
    : `${BRAND.name}: Your balance is ${money(amount)}. TEST link, nothing is charged yet:\n${url}${notice ? `\n${notice}` : ''}\nQuestions: ${BRAND.phone}\n${BRAND.email}`
  const emailBody = [
    'Hello,',
    '',
    `Your ${BRAND.name} balance is ${money(amount)}.`,
    'This is a TEST payment page. No live charge is made in this demo.',
    notice,
    url,
    '',
    BRAND.legalName,
    BRAND.phone,
    BRAND.email,
  ].join('\n')
  return {
    sms,
    emailFrom: `${BRAND.name} <${BRAND.email}>`,
    emailSubject: `Your ${BRAND.name} invoice (TEST)`,
    emailBody,
  }
}

export function reviewPreview(channel: 'sms' | 'email', customerName: string, reviewUrl: string): string {
  const first = customerName.split(' ')[0] || 'there'
  if (channel === 'sms') {
    return `${BRAND.name}: Thank you, ${first}. A short review helps a local crew. TEST link, not sent:\n${reviewUrl}\n${BRAND.phone}`
  }
  return [
    `From: ${BRAND.name} <${BRAND.email}>`,
    `Subject: How did we do? (TEST)`,
    '',
    `Thank you, ${first}.`,
    'If the visit went well, a short review helps a local crew. This is a TEST request. It was not sent.',
    reviewUrl,
    '',
    BRAND.legalName,
    BRAND.phone,
    BRAND.email,
  ].join('\n')
}
