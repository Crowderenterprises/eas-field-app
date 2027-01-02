import { addDays, addDaysToTimestamp, daysBetween } from './format.ts'
import type { StoreData } from './types.ts'

function moveTs(iso: string | null, delta: number): string | null {
  return iso ? addDaysToTimestamp(iso, delta) : null
}

/** Keep the sample week centered on today so the demo still reads as "today" tomorrow. */
export function shiftStore(data: StoreData, todayISO: string): boolean {
  if (!data.anchorDate || data.anchorDate === todayISO) return false
  const delta = daysBetween(data.anchorDate, todayISO)
  for (const job of data.jobs) {
    job.date = addDays(job.date, delta)
    job.createdAt = moveTs(job.createdAt, delta) as string
  }
  for (const payment of data.payments) {
    payment.createdAt = moveTs(payment.createdAt, delta) as string
    payment.confirmedAt = moveTs(payment.confirmedAt, delta)
  }
  for (const link of data.links) {
    link.createdAt = moveTs(link.createdAt, delta) as string
    link.sentAt = moveTs(link.sentAt, delta)
  }
  for (const message of data.messages) message.createdAt = moveTs(message.createdAt, delta) as string
  for (const estimate of data.estimates) {
    estimate.createdAt = moveTs(estimate.createdAt, delta) as string
    estimate.signedAt = moveTs(estimate.signedAt, delta)
  }
  for (const entry of data.timeEntries ?? []) {
    entry.inAt = moveTs(entry.inAt, delta) as string
    entry.outAt = moveTs(entry.outAt, delta)
  }
  for (const review of data.reviews) review.createdAt = moveTs(review.createdAt, delta) as string
  for (const payout of data.payouts) payout.createdAt = moveTs(payout.createdAt, delta) as string
  for (const settlement of data.settlements) {
    settlement.start = addDays(settlement.start, delta)
    settlement.end = addDays(settlement.end, delta)
    settlement.createdAt = moveTs(settlement.createdAt, delta) as string
  }
  for (const item of data.activity) item.createdAt = moveTs(item.createdAt, delta) as string
  for (const photo of data.photos) photo.createdAt = moveTs(photo.createdAt, delta) as string
  for (const job of data.jobs) job.paySignedAt = moveTs(job.paySignedAt, delta)
  for (const invoice of data.invoices ?? []) {
    invoice.createdAt = moveTs(invoice.createdAt, delta) as string
    invoice.signedAt = moveTs(invoice.signedAt, delta)
  }
  for (const entry of data.auditLog ?? []) entry.at = moveTs(entry.at, delta) as string
  for (const entry of data.calendarOutbox ?? []) {
    entry.date = addDays(entry.date, delta)
    entry.createdAt = moveTs(entry.createdAt, delta) as string
  }
  data.anchorDate = todayISO
  return true
}
