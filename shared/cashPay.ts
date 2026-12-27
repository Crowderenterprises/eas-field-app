import { jobMoney } from './selectors.ts'
import type { Job, StoreData } from './types.ts'

export function cashHeldBy(data: StoreData, job: Job): string | null {
  if (jobMoney(data, job).state !== 'paid') return null
  const cash = data.payments.some((payment) => payment.jobId === job.id && payment.status === 'succeeded' && payment.method === 'cash')
  if (!cash) return null
  const tech = data.techs.find((entry) => entry.id === job.techId)
  const name = tech?.name.split(' ')[0] || 'the technician'
  return `Paid — cash (held by ${name})`
}
