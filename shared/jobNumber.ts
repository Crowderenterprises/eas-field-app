import type { Job } from './types.ts'

export const FIRST_JOB_NUMBER = 1001

export function jobPayCode(job: { id: string; jobNumber?: number | null }): string {
  if (typeof job.jobNumber === 'number' && Number.isInteger(job.jobNumber) && job.jobNumber >= FIRST_JOB_NUMBER) {
    return `EAS-${job.jobNumber}`
  }
  const shortId = job.id.startsWith('job_') ? job.id.slice(4) : job.id
  return `EAS-${shortId}`
}

export function nextJobNumber(jobs: { jobNumber?: number | null }[]): number {
  const highest = jobs.reduce((max, job) => {
    const value = typeof job.jobNumber === 'number' && Number.isInteger(job.jobNumber) ? job.jobNumber : 0
    return value > max ? value : max
  }, FIRST_JOB_NUMBER - 1)
  return Math.max(FIRST_JOB_NUMBER, highest + 1)
}

/** Give every job a short number. Existing numbers stay put. Missing ones fill in created-at order. */
export function assignJobNumbers(jobs: Job[]): boolean {
  let changed = false
  const missing = jobs
    .filter((job) => !(typeof job.jobNumber === 'number' && Number.isInteger(job.jobNumber) && job.jobNumber >= FIRST_JOB_NUMBER))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  for (const job of missing) {
    job.jobNumber = nextJobNumber(jobs)
    changed = true
  }
  return changed
}
