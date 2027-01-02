import { jobMoney } from '../shared/selectors.ts'
import { showUpChip } from '../shared/showUp.ts'
import type { Job } from '../shared/types.ts'
import { useData } from './data.tsx'
import { OpenJobArticle } from './jobCardOpen.tsx'
import { CompactJobMaps, CompactJobSummary } from './compactJob.tsx'
export function jobIsSigned(data: { estimates: { status: string; jobId: string | null; customerId: string }[] }, job: Job) {
  if (job.paySignedAt && job.paySignName) return true
  if (job.estimateRemoteStatus === 'approved') return true
  return data.estimates.some((estimate) => estimate.status === 'signed' && (estimate.jobId === job.id || estimate.customerId === job.customerId))
}

export function ShowUpCard({ job, highlighted = false }: { job: Job; highlighted?: boolean; legLabel?: string }) {
  const { data } = useData()
  const summary = jobMoney(data, job)
  const signed = jobIsSigned(data, job)
  const chip = showUpChip({ status: job.status, signed, paid: summary.state === 'paid' })
  const to = "/jobs/" + job.id
  return (
    <OpenJobArticle to={to} className={highlighted ? 'card stack show-card compact-job-card route-hit' : 'card stack show-card compact-job-card'} id={"show-" + job.id} data-testid={"show-" + job.id}>
      <CompactJobSummary
        job={job}
        to={to}
        status={<span className={"chip show-" + chip.replaceAll(' ', '-').toLowerCase()} data-testid={"show-chip-" + job.id}>{chip}</span>}
      />
      <CompactJobMaps job={job} testIds />
    </OpenJobArticle>
  )
}
