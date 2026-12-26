import { INVOICE_NOTE_DRAFT, disclosureVisible, invoicePaidLines } from '../shared/billing.ts'
import { BRAND } from '../shared/brand.ts'
import { isDnd, jobMoney } from '../shared/selectors.ts'
import type { Customer, DocumentSend, Estimate, Job, StoreData } from '../shared/types.ts'
import { fileContactDocument, type WriteLog } from './highlevelFiles.ts'
import { highlevelSendOn } from './highlevelSync.ts'
import { buildPdf, documentName, jpegFromDataUrl, splitClientName } from './pilotPdf.ts'
import { sampleDataOn } from './sampleData.ts'

const API = 'https://services.leadconnectorhq.com'
export const DEFAULT_DOCUMENT_MESSAGE = 'Hi <First>, here is your invoice from Express Air Solutions with photos of the work. Questions? Call (470) 470-4078.'
export const BUSINESS_FROM_NUMBER = '+14704704078'

export function fillDocumentMessage(template: string, customerName: string, kind: 'invoice' | 'estimate') {
  const first = customerName.trim().split(/\s+/)[0] || 'there'
  const noun = kind === 'estimate' ? 'estimate' : 'invoice'
  return template.replaceAll('<First>', first).replaceAll('invoice', noun)
}

export function photoPages(data: StoreData, jobId: string) {
  return data.photos.filter((photo) => photo.jobId === jobId).flatMap((photo) => {
    const jpeg = jpegFromDataUrl(photo.dataUrl)
    return jpeg ? [{ label: `${photo.label} ${photo.kind.toUpperCase()}`, jpeg }] : []
  })
}

export function buildJobDocument(data: StoreData, job: Job, kind: 'invoice' | 'estimate', estimate?: Estimate) {
  const customer = data.customers.find((entry) => entry.id === (estimate?.customerId ?? job.customerId))
  if (!customer) throw new Error('Customer not found.')
  const pages = photoPages(data, job.id)
  const money = jobMoney(data, job)
  const number = kind === 'estimate'
    ? (estimate?.id.replace(/^est_/, '').slice(-8) || '1')
    : `INV-${job.id.replace(/[^A-Za-z0-9]/g, '').slice(-8).toUpperCase()}`
  const paid = money.state === 'paid'
  const paidRow = data.payments.find((payment) => payment.jobId === job.id && payment.status === 'succeeded')
  const surcharge = paidRow ? Math.max(0, paidRow.surcharge - (paidRow.surchargeRefunded ?? 0)) : 0
  const lines = kind === 'estimate'
    ? [
      `Estimate ${number}`,
      customer.name,
      ...(estimate?.lines ?? job.lines).map((line) => `${line.name} $${line.price.toFixed(2)}`),
      estimate?.status === 'signed' ? `Signed by ${estimate.signatureName}` : 'Not signed',
    ]
    : [
      paid ? `Invoice ${number} PAID` : `Invoice ${number}`,
      customer.name,
      'Original items',
      ...(job.originalLines?.length ? job.originalLines : job.lines).map((line) => `${line.name} $${line.price.toFixed(2)}`),
      ...(data.changeOrders ?? []).filter((order) => order.jobId === job.id).flatMap((order) => [
        `Change order CO${order.number} ${order.status}`,
        ...order.added.map((row) => `Added ${row.name} $${row.price.toFixed(2)}`),
        ...order.removed.map((row) => `Removed ${row.name} $${row.price.toFixed(2)}`),
        `New total $${order.newTotal.toFixed(2)}`,
      ]),
      ...data.payments.filter((payment) => payment.jobId === job.id && payment.status === 'succeeded').map((payment) => `Payment received $${payment.amount.toFixed(2)}`),
      ...(!paid && disclosureVisible() ? [INVOICE_NOTE_DRAFT] : []),
      ...(paid && surcharge > 0 && disclosureVisible()
        ? invoicePaidLines(paidRow?.amount ?? money.price, surcharge, (paidRow?.amount ?? money.price) + surcharge + money.tipAmount)
        : [`Total $${(money.price + surcharge + money.tipAmount).toFixed(2)}`]),
      paid ? 'PAID' : 'UNPAID',
    ]
  const fileName = kind === 'estimate'
    ? documentName('Estimate', customer.name, number, estimate?.status === 'signed' ? '_SIGNED' : '')
    : documentName('Invoice', customer.name, number, paid ? '_PAID' : '')
  return { customer, fileName, pdf: buildPdf(lines, pages), labels: pages.map((page) => page.label), number, paid }
}

function contactRemote(data: StoreData, customer: Customer) {
  return data.crmLinks?.find((link) => link.kind === 'contact' && link.localId === customer.id)?.remoteId ?? ''
}

export function needsSendConfirm(_data: StoreData, job: Job, tags: string[], dndFlag: boolean) {
  return isDnd(job) || dndFlag || tags.some((tag) => tag.trim().toLowerCase() === 'mister brush')
}

function usableEmail(email: string) {
  const value = email.trim().toLowerCase()
  return value.includes('@') && !value.includes('enterprisescrowder')
}

function usablePhone(phone: string) {
  return phone.replace(/\D/g, '').length >= 10
}

export async function sendDocument(input: {
  data: StoreData
  job: Job
  kind: 'invoice' | 'estimate'
  estimate?: Estimate
  message: string
  confirmSend: string
  resend: boolean
  env: NodeJS.ProcessEnv
  fetchImpl: typeof fetch
  actor: string
}): Promise<{ sends: DocumentSend[]; blocked?: string }> {
  if (sampleDataOn(input.env) || !highlevelSendOn(input.env)) {
    return { sends: [], blocked: 'Sending stays off until HIGHLEVEL_SEND=1. Nothing was sent.' }
  }
  const built = buildJobDocument(input.data, input.job, input.kind, input.estimate)
  const token = input.env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const contactId = contactRemote(input.data, built.customer)
  if (!contactId) return { sends: [], blocked: 'This job is not linked to a HighLevel contact.' }
  const contactRes = await input.fetchImpl(`${API}/contacts/${encodeURIComponent(contactId)}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', Version: '2021-07-28' },
  })
  const contactBody = contactRes.ok ? await contactRes.json().catch(() => ({})) as { contact?: { phone?: string; email?: string; tags?: string[]; dnd?: boolean }; phone?: string; email?: string; tags?: string[]; dnd?: boolean } : {}
  const contact = contactBody.contact ?? contactBody
  const tags = Array.isArray(contact.tags) ? contact.tags.map(String) : []
  if (needsSendConfirm(input.data, input.job, tags, contact.dnd === true) && input.confirmSend !== 'SEND') {
    return { sends: [], blocked: 'This contact is do-not-text. Type SEND to send while on site.' }
  }
  const prior = (input.data.documentSends ?? []).some((row) => row.jobId === input.job.id && row.kind === input.kind && row.status !== 'failed')
  if (prior && !input.resend) return { sends: [], blocked: 'This document was already sent. Confirm the resend before sending it again.' }
  const phone = String(contact.phone ?? '').trim()
  const email = String(contact.email ?? '').trim()
  const sendText = usablePhone(phone)
  const sendEmail = usableEmail(email)
  if (!sendText && !sendEmail) {
    return { sends: [], blocked: 'This contact has no usable phone or email, so the document was not sent.' }
  }

  const log: WriteLog[] = []
  const filed = await fileContactDocument({
    contactId,
    clientName: built.customer.name,
    fileName: built.fileName,
    bytes: built.pdf,
    contentType: 'application/pdf',
  }, input.env, input.fetchImpl, log)
  const attachment = filed?.mediaUrl
  if (!attachment) return { sends: [], blocked: 'The PDF was not filed, so it was not sent.' }

  const text = fillDocumentMessage(input.message || input.data.settings.documentMessage || DEFAULT_DOCUMENT_MESSAGE, built.customer.name, input.kind)
  const sends: DocumentSend[] = []
  if (sendText) {
    const sent = await postMessage(input.fetchImpl, token, {
      type: 'SMS',
      contactId,
      message: `${text} ${attachment}`,
      attachments: [attachment],
      fromNumber: BUSINESS_FROM_NUMBER,
      toNumber: phone,
    })
    sends.push(record(input, sent, 'sms'))
  }
  if (sendEmail) {
    const sent = await postMessage(input.fetchImpl, token, {
      type: 'Email',
      contactId,
      emailFrom: BRAND.email,
      emailTo: email,
      subject: built.fileName,
      html: `<p>${text}</p>`,
      attachments: [attachment],
    })
    sends.push(record(input, sent, 'email'))
  }
  const channels = sends.map((row) => row.channel === 'sms' ? 'text' : 'email')
  await input.fetchImpl(`${API}/contacts/${encodeURIComponent(contactId)}/notes`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
    body: JSON.stringify({ body: `EAS job ${input.job.id}: sent ${input.kind} ${built.fileName} by ${channels.join(' and ')}.` }),
  })
  return { sends }
}

async function postMessage(fetchImpl: typeof fetch, token: string, body: Record<string, unknown>) {
  const response = await fetchImpl(`${API}/conversations/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
    body: JSON.stringify(body),
  })
  const payload = await response.json().catch(() => ({})) as { messageId?: string; status?: string }
  return { ok: response.ok, messageId: payload.messageId ?? '', status: payload.status || (response.ok ? 'pending' : 'failed') }
}

function record(input: { job: Job; kind: 'invoice' | 'estimate'; estimate?: Estimate; actor: string }, sent: { messageId: string; status: string }, channel: 'sms' | 'email'): DocumentSend {
  return {
    id: `send_${sent.messageId || channel}_${Date.now()}`,
    jobId: input.job.id,
    estimateId: input.estimate?.id ?? null,
    kind: input.kind,
    channel,
    messageId: sent.messageId,
    status: sent.status,
    createdAt: new Date().toISOString(),
    recordedByName: input.actor,
  }
}

export function folderName(customer: Customer, contactId: string) {
  return `Clients/${splitClientName(customer.name).display} - ${contactId}`
}
