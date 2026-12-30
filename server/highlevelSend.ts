import { disclosureVisible } from '../shared/billing.ts'
import { documentTermsVersion } from '../shared/estimateTerms.ts'
import { BRAND } from '../shared/brand.ts'
import { isDnd, jobMoney, lineAmount } from '../shared/selectors.ts'
import type { Customer, DocumentSend, Estimate, Job, StoreData } from '../shared/types.ts'
import { fileContactDocument, type WriteLog } from './highlevelFiles.ts'
import { highlevelSendOn } from './highlevelSync.ts'
import { renderDocumentPdf, pngFromDataUrl, imageFromDataUrl } from './estimatePdf.ts'
import { createRemoteEstimate, estimateSignMessage, estimatesConfigured } from './estimatesApi.ts'
import { documentName, splitClientName } from './pilotPdf.ts'
import { sampleDataOn } from './sampleData.ts'
import { formatAddress } from '../shared/format.ts'
import { jobPayCode } from '../shared/jobNumber.ts'
import { invoiceChangeSignatures, localInvoiceSignature, resolveInvoiceSignature } from './invoiceSignature.ts'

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
    const image = imageFromDataUrl(photo.dataUrl)
    return image ? [{ label: `${photo.label} ${photo.kind.toUpperCase()}`.trim(), bytes: image.bytes, contentType: image.contentType, dataUrl: photo.dataUrl }] : []
  })
}

function addDays(iso: string, days: number) {
  const [year, month, day] = iso.split('-').map(Number)
  const next = new Date(Date.UTC(year, month - 1, day + days))
  return next.toISOString().slice(0, 10)
}

export async function buildJobDocument(data: StoreData, job: Job, kind: 'invoice' | 'estimate' | 'change_order', estimate?: Estimate, changeOrderId?: string, remote: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch; localOnly?: boolean } = {}) {
  const customer = data.customers.find((entry) => entry.id === (estimate?.customerId ?? job.customerId))
  if (!customer) throw new Error('Customer not found.')
  const pages = photoPages(data, job.id)
  const money = jobMoney(data, job)
  const order = changeOrderId ? (data.changeOrders ?? []).find((entry) => entry.id === changeOrderId) : undefined
  const number = kind === 'invoice'
    ? jobPayCode(job)
    : (job.estimateRemoteNumber || estimate?.id.replace(/^est_/, '').slice(-8) || '1')
  const paid = money.state === 'paid'
  const paidRow = data.payments.find((payment) => payment.jobId === job.id && payment.status === 'succeeded')
  const surcharge = paidRow ? Math.max(0, paidRow.surcharge - (paidRow.surchargeRefunded ?? 0)) : 0
  const sourceLines = kind === 'change_order' && order
    ? order.lines
    : kind === 'estimate'
      ? (estimate?.lines ?? job.lines).map((line) => {
        const jobLine = job.lines.find((entry) => entry.id === line.id) ?? job.lines.find((entry) => entry.name === line.name)
        return { name: line.name, description: jobLine?.description || '', quantity: jobLine?.quantity || 1, price: line.price }
      })
      : (job.originalLines?.length ? job.originalLines : job.lines).map((line) => ({ name: line.name, description: line.description ?? '', quantity: line.quantity || 1, price: line.price }))
  const extra = kind === 'invoice'
    ? (data.changeOrders ?? []).filter((entry) => entry.jobId === job.id && entry.status === 'signed').flatMap((entry) => entry.added.map((row) => ({ name: `Added: ${row.name}`, description: row.detail, quantity: 1, price: row.price })))
    : []
  const lines = [...sourceLines, ...extra]
  const subtotal = lines.reduce((sum, line) => sum + lineAmount(line), 0)
  const payments = kind === 'invoice'
    ? data.payments.filter((payment) => payment.jobId === job.id && payment.status === 'succeeded').map((payment) => ({ label: 'Payment received', amount: payment.amount }))
    : []
  const paidAmount = payments.reduce((sum, payment) => sum + payment.amount, 0)
  const total = kind === 'invoice' ? Math.max(0, subtotal + surcharge + money.tipAmount - paidAmount) : (order?.newTotal ?? subtotal)
  const invoiceSignature = kind === 'invoice'
    ? (remote.localOnly ? localInvoiceSignature(data, job, estimate) : await resolveInvoiceSignature(data, job, estimate, remote.env ?? process.env, remote.fetchImpl ?? globalThis.fetch))
    : null
  const invoiceChanges = kind === 'invoice' ? invoiceChangeSignatures(data, job.id) : []
  // Signed documents keep the terms they were signed under; unsigned ones show the current v6 terms.
  const jobEstimate = estimate ?? data.estimates.find((entry) => entry.jobId === job.id)
  const storedTermsVersion = kind === 'change_order' && order
    ? order.termsVersion
    : (job.termsVersion || jobEstimate?.termsVersion || (kind === 'invoice' ? invoiceSignature?.termsVersion : null) || null)
  const documentSigned = kind === 'change_order' && order
    ? order.status === 'signed' || Boolean(order.signedAt)
    : kind === 'invoice' && invoiceSignature
      ? invoiceSignature.signed
      : Boolean(
        job.paySignedAt || job.paySignName || job.remoteSignedAt || job.estimateRemoteStatus === 'approved'
        || jobEstimate?.status === 'signed' || estimate?.status === 'signed',
      )
  const termsVersion = documentTermsVersion(Boolean(documentSigned), storedTermsVersion)
  const pdf = await renderDocumentPdf({
    kind,
    number: kind === 'change_order' && order ? `${number}-CO${order.number}` : number,
    customerName: customer.name,
    customerPhone: customer.phone,
    serviceAddress: formatAddress(customer),
    issuedDate: job.date,
    validUntil: addDays(job.date, 30),
    lines,
    subtotal,
    surcharge: kind === 'invoice' && disclosureVisible() ? surcharge : 0,
    total: kind === 'invoice' && paid ? subtotal + surcharge + money.tipAmount : total,
    paid: kind === 'invoice' && paid,
    payments,
    signatureName: invoiceSignature ? invoiceSignature.name : (order?.signatureName || estimate?.signatureName || job.paySignName),
    signaturePng: invoiceSignature ? (imageFromDataUrl(invoiceSignature.image)?.bytes ?? null) : pngFromDataUrl(order?.signatureDataUrl || estimate?.signatureDataUrl || job.paySignDataUrl),
    signedAt: invoiceSignature ? invoiceSignature.signedAt : (order?.signedAt || estimate?.signedAt || job.paySignedAt),
    estimateNumber: job.estimateRemoteNumber || estimate?.id || '',
    changeOrderSignatures: kind === 'invoice'
      ? invoiceChanges.map((entry) => ({
        number: entry.number,
        name: entry.name,
        png: imageFromDataUrl(entry.signatureDataUrl)?.bytes ?? null,
        signedAt: entry.signedAt,
      }))
      : undefined,
    photos: pages.map((page) => ({ bytes: page.bytes, contentType: page.contentType, caption: page.label })),
    photosHeading: 'Before and after photos',
    termsVersion,
    deliveryContact: [customer.email, customer.phone].filter((value) => value && !value.toLowerCase().includes('gmail.com') && !value.toLowerCase().includes('enterprisescrowder')).join(' · '),
  })
  const fileName = kind === 'invoice'
    ? documentName('Invoice', customer.name, number, paid ? '_PAID' : '')
    : documentName('Estimate', customer.name, number, kind === 'change_order' && order ? `_CO${order.number}` : estimate?.status === 'signed' || (job.paySignedAt && job.paySignName) ? '_SIGNED' : '')
  const documentNumber = kind === 'change_order' && order ? `${number}-CO${order.number}` : number
  return {
    customer,
    fileName,
    pdf,
    labels: pages.map((page) => page.label),
    number,
    paid,
    document: {
      kind,
      number: documentNumber,
      customerName: customer.name,
      customerPhone: customer.phone,
      serviceAddress: formatAddress(customer),
      issuedDate: job.date,
      validUntil: addDays(job.date, 30),
      lines: lines.map((line) => ({
        name: line.name,
        description: line.description,
        quantity: line.quantity || 1,
        unitPrice: line.price,
        amount: lineAmount(line),
      })),
      subtotal,
      surcharge: kind === 'invoice' && disclosureVisible() ? surcharge : 0,
      total: kind === 'invoice' && paid ? subtotal + surcharge + money.tipAmount : total,
      paid: kind === 'invoice' && paid,
      payments,
      signatureName: invoiceSignature ? invoiceSignature.name : (order?.signatureName || estimate?.signatureName || job.paySignName),
      signedAt: invoiceSignature ? invoiceSignature.signedAt : (order?.signedAt || estimate?.signedAt || job.paySignedAt),
      ...(invoiceSignature ? { signatureDataUrl: invoiceSignature.image, changeOrderSignatures: invoiceChanges } : {}),
      estimateNumber: job.estimateRemoteNumber || estimate?.id || '',
      photosHeading: 'Before and after photos',
      termsVersion,
      photos: pages.map((page) => ({ caption: page.label, dataUrl: page.dataUrl })),
    },
  }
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
  if (input.kind === 'estimate') return sendEstimateLink(input)
  const built = await buildJobDocument(input.data, input.job, input.kind, input.estimate, undefined, { env: input.env, fetchImpl: input.fetchImpl })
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
  // Owner rule (Dec 28, 2026): when the customer has an email, always send it to both text and email.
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

async function sendEstimateLink(input: {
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
  if (!estimatesConfigured(input.env)) {
    return { sends: [], blocked: 'The estimate signing link is not configured. Set EAS_ESTIMATES_API_KEY. Nothing was sent.' }
  }
  const customer = input.data.customers.find((entry) => entry.id === input.job.customerId)
  if (!customer) return { sends: [], blocked: 'Customer not found.' }
  let url = input.job.estimateSignUrl
  if (!input.job.estimateSignToken) {
    try {
      const created = await createRemoteEstimate({ data: input.data, job: input.job, customer, env: input.env, fetchImpl: input.fetchImpl })
      input.job.estimateSignToken = created.token
      input.job.estimateSignUrl = created.url
      input.job.estimateRemoteId = created.id
      input.job.estimateRemoteNumber = created.number
      url = created.url
    } catch (error) {
      return { sends: [], blocked: error instanceof Error ? error.message : 'The estimate signing link could not be created.' }
    }
  }
  const token = input.env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const contactId = contactRemote(input.data, customer)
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
  const prior = (input.data.documentSends ?? []).some((row) => row.jobId === input.job.id && row.kind === 'estimate' && row.status !== 'failed')
  if (prior && !input.resend) return { sends: [], blocked: 'This document was already sent. Confirm the resend before sending it again.' }
  const phone = String(contact.phone ?? '').trim()
  const email = String(contact.email ?? '').trim()
  const sendText = usablePhone(phone)
  const sendEmail = usableEmail(email)
  if (!sendText && !sendEmail) return { sends: [], blocked: 'This contact has no usable phone or email, so the document was not sent.' }
  const text = estimateSignMessage(customer.name, url)
  const sends: DocumentSend[] = []
  if (sendText) {
    const sent = await postMessage(input.fetchImpl, token, {
      type: 'SMS',
      contactId,
      message: text,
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
      subject: 'Your Express Air Solutions estimate',
      html: `<p>${text}</p>`,
    })
    sends.push(record(input, sent, 'email'))
  }
  await input.fetchImpl(`${API}/contacts/${encodeURIComponent(contactId)}/notes`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
    body: JSON.stringify({ body: `EAS job ${input.job.id}: sent estimate signing link ${url}.` }),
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
