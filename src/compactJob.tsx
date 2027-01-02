import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { directionLinks, formatAddress, formatDay, formatTime, formatWindow } from '../shared/format.ts'
import { visitNotes } from '../shared/showUp.ts'
import type { Job } from '../shared/types.ts'
import { useData } from './data.tsx'
import { JobDetailsCue } from './jobCardOpen.tsx'
import { StatusChip } from './ui.tsx'

export function CompactJobSummary({ job, to, prefix = '', showDate = false, status }: {
  job: Job
  to: string
  prefix?: string
  showDate?: boolean
  status?: ReactNode
}) {
  const { data } = useData()
  const customer = data.customers.find((item) => item.id === job.customerId)
  const shortAddress = customer ? [customer.line1, customer.city].filter(Boolean).join(', ') : ''
  const services = [...new Set(job.lines.filter((line) => line.name).map((line) => line.name))]
  const hasNotes = Boolean(visitNotes(job.customerNotes, customer?.notes, job.officeNotes, job.customerUpdate?.note))
  return (
    <div className="compact-job-summary">
      <div className="between">
        <strong className="compact-job-time">{showDate ? formatDay(job.date, false) + ' · ' : ''}{job.end ? formatWindow(job.start, job.end) : formatTime(job.start)}</strong>
        {status ?? <StatusChip status={job.status} />}
      </div>
      <div className="job-card-title">
        <Link to={to} className="compact-job-name">{prefix}{customer?.name ?? 'Customer'}</Link>
        <JobDetailsCue />
      </div>
      {shortAddress && <p className="compact-job-address">{shortAddress}</p>}
      {(services.length > 0 || hasNotes) && (
        <div className="compact-job-service-row">
          <span className="compact-job-service">{services.join(', ')}</span>
          {hasNotes && <span className="compact-job-notes">Has notes</span>}
        </div>
      )}
    </div>
  )
}

export function CompactJobMaps({ job, onlyBeforeStart = true, testIds = false }: {
  job: Job
  onlyBeforeStart?: boolean
  testIds?: boolean
}) {
  const { data } = useData()
  const customer = data.customers.find((item) => item.id === job.customerId)
  if (!customer || job.status === 'cancelled') return null
  if (onlyBeforeStart && job.status !== 'scheduled' && job.status !== 'on_my_way') return null
  const links = directionLinks(formatAddress(customer), customer.geocodeApproximate ? undefined : customer)
  return (
    <div className="card-directions">
      <CardDirectionsLabel />
      <div className="dir-grid" data-testid={testIds ? 'directions-apps-' + job.id : undefined}>
        <a href={links.google} target="_blank" rel="noreferrer">Google</a>
        <a href={links.apple} target="_blank" rel="noreferrer">Apple</a>
        <a href={links.waze} target="_blank" rel="noreferrer" data-testid={testIds ? 'waze-' + job.id : undefined}>Waze</a>
      </div>
    </div>
  )
}

export function JobNotesBox({ jobId }: { jobId: string }) {
  const { data } = useData()
  const job = data.jobs.find((item) => item.id === jobId)
  if (!job) return null
  const customer = data.customers.find((item) => item.id === job.customerId)
  const notes = visitNotes(job.customerNotes, customer?.notes, job.officeNotes, job.customerUpdate?.note)
  if (!notes) return null
  return (
    <div className="show-notes job-notes-box" data-testid="office-job-notes">
      <strong className="job-notes-heading">Notes</strong>
      <div>{notes}</div>
    </div>
  )
}

export function CardDirectionsLabel() {
  return (
      <span className="card-directions-label">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z" />
          <circle cx="12" cy="10" r="3" />
        </svg>
        Directions
      </span>
  )
}
