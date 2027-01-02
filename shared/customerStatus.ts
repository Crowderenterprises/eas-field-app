import type { CustomerUpdate, CustomerUpdateStatus, Job } from './types.ts'

/** Customer status options for the "Update status" menu on a job (Dec 29, 2026). Separate from the job's own progress status. */
export const CUSTOMER_UPDATE_STATUSES: CustomerUpdateStatus[] = ['follow_up', 'call_back', 'reschedule_needed', 'lost', 'cancelled']

export const CUSTOMER_UPDATE_LABEL: Record<CustomerUpdateStatus, string> = {
  follow_up: 'Follow up',
  call_back: 'Call back',
  reschedule_needed: 'Reschedule needed',
  lost: 'Not interested / Lost',
  cancelled: 'Cancelled',
}

export const CUSTOMER_UPDATE_HINT: Record<CustomerUpdateStatus, string> = {
  follow_up: 'Estimate given, waiting on the customer',
  call_back: 'Customer asked to be called back',
  reschedule_needed: 'Customer needs a new date or time',
  lost: 'Customer is not interested',
  cancelled: 'Job is cancelled',
}

export function isCustomerUpdateStatus(value: unknown): value is CustomerUpdateStatus {
  return typeof value === 'string' && (CUSTOMER_UPDATE_STATUSES as string[]).includes(value)
}

/** Short chip text, e.g. "Follow up · Jan 5". */
export function customerUpdateChipText(update: CustomerUpdate | null | undefined, formatDate?: (date: string) => string): string {
  if (!update) return ''
  const label = CUSTOMER_UPDATE_LABEL[update.status] ?? update.status
  if (!update.date) return label
  const day = formatDate ? formatDate(update.date) : update.date
  return `${label} · ${day}${update.time ? ` ${update.time}` : ''}`
}

export function customerUpdateOf(job: Pick<Job, 'customerUpdate'>): CustomerUpdate | null {
  return job.customerUpdate ?? null
}

/** Follow up / Call back entries that have a date, soonest first. */
export function followUpSortKey(update: CustomerUpdate): string {
  return `${update.date}T${update.time || '00:00'}`
}
