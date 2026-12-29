import { CUSTOMER_UPDATE_LABEL } from '../shared/customerStatus.ts'
import { jobPayCode } from '../shared/jobNumber.ts'
import type { CustomerUpdate, Job, StoreData } from '../shared/types.ts'
import { BLOCKED_CALENDAR_ID } from './highlevelImport.ts'
import { highlevelSendOn } from './highlevelSync.ts'
import { sampleDataOn } from './sampleData.ts'

/**
 * HighLevel updates for the job "Update status" menu (Follow up, Call back, Reschedule needed, Lost, Cancelled).
 * Writes only to the linked contact (tag + note) and the linked opportunity. Never messages the customer,
 * never writes to an appointment, and never touches the blocked calendar.
 */

const API = 'https://services.leadconnectorhq.com'

export const CUSTOMER_STATUS_TAGS = ['follow-up', 'call-back', 'reschedule-needed', 'lost', 'cancelled'] as const

export type CustomerStatusCrmEntry = {
  id: string
  jobId: string
  /** The status that was set, or 'cleared'. */
  status: CustomerUpdate['status'] | 'cleared'
  update: CustomerUpdate | null
  createdAt: string
  state: 'queued' | 'sent' | 'failed' | 'skipped'
  attempts: number
  detail: string
}

type QueueData = StoreData & { customerStatusCrmQueue?: CustomerStatusCrmEntry[] }

export function customerStatusTag(status: CustomerUpdate['status']): string {
  return status.replaceAll('_', '-')
}

function queueOf(data: StoreData): CustomerStatusCrmEntry[] {
  const box = data as QueueData
  if (!Array.isArray(box.customerStatusCrmQueue)) box.customerStatusCrmQueue = []
  return box.customerStatusCrmQueue
}

export function queueCustomerStatusCrm(data: StoreData, job: Job, status: CustomerStatusCrmEntry['status'], update: CustomerUpdate | null) {
  const queue = queueOf(data)
  queue.push({
    id: `csc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    jobId: job.id,
    status,
    update: update ? { ...update } : null,
    createdAt: new Date().toISOString(),
    state: 'queued',
    attempts: 0,
    detail: '',
  })
  if (queue.length > 300) queue.splice(0, queue.length - 300)
}

export function customerStatusCrmPending(data: StoreData): boolean {
  return ((data as QueueData).customerStatusCrmQueue ?? []).some((entry) => entry.state === 'queued')
}

function whenText(update: CustomerUpdate): string {
  if (!update.date) return ''
  return update.time ? `${update.date} ${update.time}` : update.date
}

/** Note body written on the linked HighLevel contact. */
export function customerStatusNote(_data: StoreData, job: Job, entry: Pick<CustomerStatusCrmEntry, 'status' | 'update'>) {
  const code = jobPayCode(job)
  if (entry.status === 'cleared' || !entry.update) {
    return {
      title: `EAS ${code} customer status cleared`,
      body: [`EAS job ${code}`, 'Customer status: cleared', 'No customer text or email was sent.'].join('\n'),
    }
  }
  const update = entry.update
  const label = CUSTOMER_UPDATE_LABEL[update.status]
  const lines = [
    `EAS job ${code}`,
    `Customer status: ${label}`,
    update.status === 'reschedule_needed' && whenText(update) ? `Requested new time: ${whenText(update)}` : '',
    update.status !== 'reschedule_needed' && whenText(update) ? `${update.status === 'call_back' ? 'Call back' : 'Follow up'}: ${whenText(update)}` : '',
    update.quotedAmount != null ? `Quoted amount: $${update.quotedAmount.toFixed(2)}` : '',
    update.reason ? `Reason: ${update.reason}` : '',
    update.note ? `Note: ${update.note}` : '',
    update.updatedBy ? `Set by: ${update.updatedBy}` : '',
    update.status === 'cancelled' ? 'The linked HighLevel appointment was not changed.' : '',
    'No customer text or email was sent.',
  ].filter(Boolean)
  return { title: `EAS ${code} customer status: ${label}`, body: lines.join('\n') }
}

/** Opportunity status for this customer status. Follow up / Call back / Reschedule needed keep the opportunity as it is. */
export function opportunityStatusFor(status: CustomerStatusCrmEntry['status']): 'lost' | 'abandoned' | null {
  if (status === 'lost') return 'lost'
  if (status === 'cancelled') return 'abandoned'
  return null
}

function headers(token: string) {
  return { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' }
}

export type CrmStepLog = { step: string; ok: boolean; detail: string }

/** Write one queued customer status change to HighLevel. */
export async function writeCustomerStatusToHighLevel(
  data: StoreData,
  entry: CustomerStatusCrmEntry,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<{ ok: boolean; skipped: boolean; log: CrmStepLog[] }> {
  const log: CrmStepLog[] = []
  if (!highlevelSendOn(env) || sampleDataOn(env)) return { ok: false, skipped: true, log }
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const job = data.jobs.find((item) => item.id === entry.jobId)
  if (!token || !job) return { ok: false, skipped: true, log }
  const contactId = data.crmLinks?.find((link) => link.kind === 'contact' && link.localId === job.customerId)?.remoteId ?? ''
  if (!contactId || contactId === BLOCKED_CALENDAR_ID) {
    log.push({ step: 'contact', ok: false, detail: 'No HighLevel contact is linked to this customer.' })
    return { ok: false, skipped: true, log }
  }
  let ok = true
  // Tags: remove the other customer-status tags, then add the new one.
  const keep = entry.status === 'cleared' ? '' : customerStatusTag(entry.status)
  const remove = CUSTOMER_STATUS_TAGS.filter((tag) => tag !== keep)
  if (remove.length) {
    const removed = await fetchImpl(`${API}/contacts/${encodeURIComponent(contactId)}/tags`, {
      method: 'DELETE',
      headers: headers(token),
      body: JSON.stringify({ tags: remove }),
    }).catch(() => null)
    log.push({ step: 'tags-remove', ok: Boolean(removed?.ok), detail: String(removed?.status ?? 'error') })
  }
  if (keep) {
    const tagged = await fetchImpl(`${API}/contacts/${encodeURIComponent(contactId)}/tags`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ tags: [keep] }),
    }).catch(() => null)
    const tagOk = Boolean(tagged?.ok)
    ok = ok && tagOk
    log.push({ step: 'tags', ok: tagOk, detail: `${keep} ${tagged?.status ?? 'error'}` })
  }
  const note = customerStatusNote(data, job, entry)
  const noted = await fetchImpl(`${API}/contacts/${encodeURIComponent(contactId)}/notes`, {
    method: 'POST',
    headers: headers(token),
    body: JSON.stringify(note),
  }).catch(() => null)
  const noteOk = Boolean(noted?.ok)
  ok = ok && noteOk
  log.push({ step: 'note', ok: noteOk, detail: String(noted?.status ?? 'error') })

  const oppStatus = opportunityStatusFor(entry.status)
  if (oppStatus) {
    const opportunityId = data.crmLinks?.find((link) => link.kind === 'opportunity' && link.localId === job.id)?.remoteId
      ?? data.crmLinks?.find((link) => link.kind === 'opportunity' && link.localId === job.customerId)?.remoteId
      ?? ''
    if (!opportunityId) {
      log.push({ step: 'opportunity', ok: true, detail: 'No linked opportunity.' })
    } else {
      const updated = await fetchImpl(`${API}/opportunities/${encodeURIComponent(opportunityId)}/status`, {
        method: 'PUT',
        headers: headers(token),
        body: JSON.stringify({ status: oppStatus }),
      }).catch(() => null)
      const oppOk = Boolean(updated?.ok)
      ok = ok && oppOk
      log.push({ step: 'opportunity', ok: oppOk, detail: `${oppStatus} ${updated?.status ?? 'error'}` })
    }
  }
  return { ok, skipped: false, log }
}

export type CustomerStatusCrmHost = {
  update: <T>(fn: (data: StoreData) => T | Promise<T>) => Promise<T>
  read: <T>(fn: (data: StoreData) => T) => Promise<T>
}

/** Deliver queued customer status writes. Network calls run outside the store lock. */
export async function deliverCustomerStatusCrm(host: CustomerStatusCrmHost, env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = globalThis.fetch) {
  const pending = await host.read((data) => ((data as QueueData).customerStatusCrmQueue ?? []).filter((entry) => entry.state === 'queued').map((entry) => ({ ...entry })))
  for (const entry of pending) {
    let result: { ok: boolean; skipped: boolean; log: CrmStepLog[] }
    try {
      const snapshot = await host.read((data) => structuredClone(data))
      result = await writeCustomerStatusToHighLevel(snapshot, entry, env, fetchImpl)
    } catch (error) {
      result = { ok: false, skipped: false, log: [{ step: 'error', ok: false, detail: error instanceof Error ? error.message : 'error' }] }
    }
    await host.update((data) => {
      const row = queueOf(data).find((item) => item.id === entry.id)
      if (!row) return
      row.attempts += 1
      row.detail = result.log.map((step) => `${step.step}:${step.detail}`).join(' ')
      if (result.skipped) row.state = 'skipped'
      else if (result.ok) row.state = 'sent'
      else if (row.attempts >= 3) row.state = 'failed'
    })
  }
}

/** The queue is internal; never show it to anyone in the app. */
export function stripCustomerStatusCrm<T extends StoreData>(data: T): T {
  const copy = data as T & QueueData
  if ('customerStatusCrmQueue' in copy) {
    const { customerStatusCrmQueue: _q, ...rest } = copy
    return rest as T
  }
  return data
}
