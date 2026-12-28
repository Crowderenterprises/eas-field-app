import { randomBytes } from 'node:crypto'
import { HIGHLEVEL_LOCATION_ID } from '../shared/goLive.ts'
import { isDnd } from '../shared/selectors.ts'
import type { CrmEvent, CrmKind, Job, StoreData } from '../shared/types.ts'
import { highlevel, type CrmDelivery } from './adapters.ts'
import { crmSendArmed, deferCrmDelivery } from './background.ts'

function uid(prefix: string) {
  return `${prefix}_${randomBytes(4).toString('hex')}`
}

export function customerContactFor(job: Job | undefined): 'not_sent' | 'suppressed' {
  return job && isDnd(job) ? 'suppressed' : 'not_sent'
}

export function locationId(env: NodeJS.ProcessEnv = process.env) {
  return env.HIGHLEVEL_LOCATION_ID?.trim() || HIGHLEVEL_LOCATION_ID
}

export async function queueCrm(
  data: StoreData,
  input: {
    kind: CrmKind
    jobId: string | null
    customerId?: string | null
    summary: string
    customerContact: 'not_sent' | 'suppressed'
  },
) {
  if (!Array.isArray(data.crmOutbox)) data.crmOutbox = []
  const event: CrmEvent = {
    id: uid('crm'),
    kind: input.kind,
    jobId: input.jobId,
    summary: input.summary,
    customerContact: input.customerContact,
    locationId: locationId(),
    status: 'held',
    reason: 'not_configured',
    createdAt: new Date().toISOString(),
  }
  const defer = deferCrmDelivery()
  let delivery: CrmDelivery = { ok: false, reason: 'not_configured' }
  if (defer && crmSendArmed()) {
    event.reason = 'not_sent'
    event.pendingDelivery = true
    if (input.customerId) event.customerId = input.customerId
    data.crmOutbox.push(event)
    data.activity.push({
      id: uid('act'),
      jobId: input.jobId,
      text: `Held for CRM: ${input.summary} Waiting to send to HighLevel. No customer text or email was sent.`,
      createdAt: event.createdAt,
    })
    return event
  }
  try {
    delivery = await highlevel.record(payloadFor(data, event, input.customerId ?? null))
  } catch {
    delivery = { ok: false, reason: 'not_sent' }
  }
  if (delivery.ok) {
    event.status = 'sent'
    event.reason = 'sent'
  } else {
    event.reason = delivery.reason
  }
  data.crmOutbox.push(event)
  const outcome = event.status === 'sent' ? 'Sent to HighLevel.' : 'Not sent.'
  data.activity.push({
    id: uid('act'),
    jobId: input.jobId,
    text: `Held for CRM: ${input.summary} ${outcome} No customer text or email was sent.`,
    createdAt: event.createdAt,
  })
  return event
}

export function payloadFor(
  data: StoreData,
  event: Pick<CrmEvent, 'kind' | 'jobId' | 'summary' | 'customerContact' | 'locationId'>,
  customerId: string | null = null,
) {
  const job = event.jobId ? data.jobs.find((entry) => entry.id === event.jobId) : undefined
  const resolvedId = customerId ?? job?.customerId ?? null
  const customer = resolvedId ? data.customers.find((entry) => entry.id === resolvedId) : undefined
  return {
    locationId: event.locationId,
    kind: event.kind,
    summary: event.summary,
    customerContact: event.customerContact,
    jobId: event.jobId,
    customerName: customer?.name ?? '',
    phone: customer?.phone ?? '',
    email: safeEmail(customer?.email),
  }
}

function safeEmail(email: string | undefined) {
  if (!email) return ''
  const blocked = ['enterprisescrowder', 'gmail.com'].join('@')
  if (email.toLowerCase() === blocked) return ''
  return email
}
