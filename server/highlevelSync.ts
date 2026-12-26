import { timingSafeEqual } from 'node:crypto'
import { isDnd } from '../shared/selectors.ts'
import type { Customer, Job, StoreData } from '../shared/types.ts'
import { locationId } from './crm.ts'

const API = 'https://services.leadconnectorhq.com'

export type SyncWrite = {
  kind: 'contact' | 'opportunity' | 'appointment' | 'note' | 'tags' | 'invoice' | 'product' | 'payment'
  localId: string
  method: 'POST' | 'PUT'
  url: string
  body: Record<string, unknown>
}

export function highlevelSendOn(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(env.HIGHLEVEL_TOKEN?.trim()) && env.HIGHLEVEL_SEND === '1'
}

export function webhookSecretOk(provided: string, env: NodeJS.ProcessEnv = process.env) {
  const expected = env.HIGHLEVEL_WEBHOOK_SECRET?.trim() ?? ''
  if (!expected || !provided) return false
  const left = Buffer.from(provided)
  const right = Buffer.from(expected)
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

export function stageFor(job: Job) {
  if (job.status === 'completed') return 'Completed'
  if (job.status === 'started') return 'In progress'
  if (job.status === 'on_my_way') return 'On the way'
  return 'Booked'
}

export function outboundPlan(data: StoreData, env: NodeJS.ProcessEnv = process.env): SyncWrite[] {
  const location = locationId(env)
  const writes: SyncWrite[] = []
  for (const item of data.catalog) {
    writes.push({
      kind: 'product',
      localId: item.id,
      method: 'POST',
      url: `${API}/products/`,
      body: {
        locationId: location,
        name: item.name,
        productType: 'SERVICE',
        description: item.sample ? `Sample item. ${item.description}` : item.description,
        price: item.price,
        unit: item.unit,
      },
    })
  }
  for (const job of data.jobs) {
    const customer = data.customers.find((entry) => entry.id === job.customerId)
    if (!customer) continue
    const dnd = isDnd(job)
    writes.push(contactWrite(customer, dnd, location))
    writes.push({
      kind: 'tags',
      localId: customer.id,
      method: 'POST',
      url: `${API}/contacts/${remoteOrLocal(data, 'contact', customer.id)}/tags`,
      body: { tags: dnd ? ['mister brush', 'do-not-disturb'] : ['express-air'] },
    })
    writes.push({
      kind: 'opportunity',
      localId: job.id,
      method: data.crmLinks?.some((link) => link.kind === 'opportunity' && link.localId === job.id) ? 'PUT' : 'POST',
      url: opportunityUrl(data, job.id),
      body: {
        locationId: location,
        name: customer.name,
        pipelineStage: stageFor(job),
        status: job.status === 'completed' ? 'won' : 'open',
        monetaryValue: job.lines.reduce((sum, line) => sum + line.price, 0),
      },
    })
    writes.push({
      kind: 'appointment',
      localId: job.id,
      method: data.crmLinks?.some((link) => link.kind === 'appointment' && link.localId === job.id) ? 'PUT' : 'POST',
      url: appointmentUrl(data, job.id),
      body: {
        locationId: location,
        title: customer.name,
        startTime: `${job.date}T${job.start}:00`,
        endTime: `${job.date}T${job.end}:00`,
        appointmentStatus: job.status === 'completed' ? 'showed' : 'confirmed',
      },
    })
    writes.push({
      kind: 'note',
      localId: job.id,
      method: 'POST',
      url: `${API}/contacts/${remoteOrLocal(data, 'contact', customer.id)}/notes`,
      body: {
        body: dnd
          ? `Job ${job.id} is a Mister Brush job. Do not message this customer.`
          : `Job ${job.id} is ${job.status}. No customer text or email was sent.`,
      },
    })
  }
  for (const invoice of data.invoices ?? []) {
    const job = data.jobs.find((entry) => entry.id === invoice.jobId)
    const dnd = Boolean(job && isDnd(job))
    writes.push({
      kind: 'invoice',
      localId: invoice.id,
      method: 'POST',
      url: `${API}/invoices`,
      body: {
        locationId: location,
        name: invoice.number,
        currency: 'USD',
        items: invoice.lines.map((line) => ({ name: line.name, amount: line.price })),
        photos: data.photos.filter((photo) => photo.jobId === invoice.jobId).map((photo) => ({ label: photo.label, kind: photo.kind })),
        sendInvoice: false,
        dnd,
      },
    })
  }
  for (const payment of data.payments.filter((entry) => entry.status === 'succeeded')) {
    const invoice = (data.invoices ?? []).find((entry) => entry.paymentId === payment.id)
    if (!invoice) continue
    writes.push({
      kind: 'payment',
      localId: payment.id,
      method: 'POST',
      url: `${API}/invoices/${remoteOrLocal(data, 'invoice', invoice.id)}/record-payment`,
      body: {
        amount: payment.amount,
        mode: payment.method,
        notes: 'Recorded in the field app. No customer message was sent.',
      },
    })
  }
  return writes
}

function contactWrite(customer: Customer, dnd: boolean, location: string): SyncWrite {
  return {
    kind: 'contact',
    localId: customer.id,
    method: 'POST',
    url: `${API}/contacts/upsert`,
    body: {
      locationId: location,
      name: customer.name,
      phone: dnd ? undefined : customer.phone,
      email: dnd ? undefined : customer.email,
      dnd,
      tags: dnd ? ['mister brush', 'do-not-disturb'] : ['express-air'],
      source: 'Express Air field app',
    },
  }
}

function remoteOrLocal(data: StoreData, kind: SyncWrite['kind'] | 'invoice', localId: string) {
  return data.crmLinks?.find((link) => link.kind === kind && link.localId === localId)?.remoteId ?? localId
}

function opportunityUrl(data: StoreData, jobId: string) {
  const remote = data.crmLinks?.find((link) => link.kind === 'opportunity' && link.localId === jobId)?.remoteId
  return remote ? `${API}/opportunities/${remote}` : `${API}/opportunities`
}

function appointmentUrl(data: StoreData, jobId: string) {
  const remote = data.crmLinks?.find((link) => link.kind === 'appointment' && link.localId === jobId)?.remoteId
  return remote ? `${API}/calendars/events/appointments/${remote}` : `${API}/calendars/events/appointments`
}

export async function sendWrites(
  writes: SyncWrite[],
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
): Promise<{ kind: string; localId: string; remoteId: string }[]> {
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const saved: { kind: string; localId: string; remoteId: string }[] = []
  for (const write of writes) {
    if (write.url.includes('/conversations') || write.url.includes('/messages')) continue
    const response = await fetchImpl(write.url, {
      method: write.method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Version: '2021-07-28',
      },
      body: JSON.stringify(write.body),
    })
    if (!response.ok) continue
    const body = await response.json().catch(() => ({})) as { id?: string; contact?: { id?: string }; opportunity?: { id?: string } }
    const remoteId = body.contact?.id ?? body.opportunity?.id ?? body.id ?? write.localId
    saved.push({ kind: write.kind, localId: write.localId, remoteId })
  }
  return saved
}

export type InboundChange = {
  eventId: string
  kind: 'contact' | 'appointment' | 'opportunity'
  remoteId: string
  updatedAt: string
  name?: string
  phone?: string
  email?: string
  dnd?: boolean
  tags?: string[]
  startTime?: string
  stage?: string
}

export function parseInbound(body: Record<string, unknown>): InboundChange {
  const kindRaw = String(body.type ?? body.kind ?? '')
  const kind = kindRaw.toLowerCase().includes('appoint')
    ? 'appointment'
    : kindRaw.toLowerCase().includes('opportun')
      ? 'opportunity'
      : 'contact'
  const remoteId = String(body.id ?? body.contactId ?? body.appointmentId ?? body.opportunityId ?? '')
  const eventId = String(body.eventId ?? `${kind}:${remoteId}:${String(body.updatedAt ?? body.dateUpdated ?? '')}`)
  return {
    eventId,
    kind,
    remoteId,
    updatedAt: String(body.updatedAt ?? body.dateUpdated ?? new Date().toISOString()),
    name: typeof body.name === 'string' ? body.name : undefined,
    phone: typeof body.phone === 'string' ? body.phone : undefined,
    email: typeof body.email === 'string' ? body.email : undefined,
    dnd: body.dnd === true,
    tags: Array.isArray(body.tags) ? body.tags.map((tag) => String(tag)) : undefined,
    startTime: typeof body.startTime === 'string' ? body.startTime : undefined,
    stage: typeof body.pipelineStage === 'string' ? body.pipelineStage : typeof body.stage === 'string' ? body.stage : undefined,
  }
}
