import type { Job, StoreData } from './types.ts'

/** First day the field app is live. Imported CRM jobs before this day were settled outside the app. */
export const APP_GO_LIVE = '2026-12-26'

export const SETTLED_OUTSIDE_APP = 'Imported, settled outside app'

export function importedFromHighLevel(job: Pick<Job, 'id' | 'recordedByName'>, data?: Pick<StoreData, 'crmLinks'>): boolean {
  if (job.recordedByName === 'HighLevel import') return true
  if (job.id.startsWith('job_hl_')) return true
  return Boolean(data?.crmLinks?.some((link) => link.kind === 'appointment' && link.localId === job.id))
}

/** Imported history from before go-live. Office can still open the job. It is not paid out in the app. */
export function settledOutsideApp(job: Pick<Job, 'id' | 'recordedByName' | 'date'>, data?: Pick<StoreData, 'crmLinks'>): boolean {
  return job.date < APP_GO_LIVE && importedFromHighLevel(job, data)
}
