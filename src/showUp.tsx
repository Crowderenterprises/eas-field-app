import { useState } from 'react'
import { Link } from 'react-router-dom'
import { formatAddress, formatWindow } from '../shared/format.ts'
import { isDnd, jobMoney } from '../shared/selectors.ts'
import { navigateLinks, notSentLine, onMyWayNotSentLabel, phoneLink, showUpChip, textSentLabel, visitNotes } from '../shared/showUp.ts'
import type { Job } from '../shared/types.ts'
import { useData, useSave } from './data.tsx'
import { ActionError, Sheet } from './ui.tsx'
import { useSession } from './session.tsx'
import { SignedNotice } from './signedNotice.tsx'
import { CustomerStatusChip } from './customerStatus.tsx'

export function jobIsSigned(data: { estimates: { status: string; jobId: string | null; customerId: string }[] }, job: Job) {
  if (job.paySignedAt && job.paySignName) return true
  if (job.estimateRemoteStatus === 'approved') return true
  return data.estimates.some((estimate) => estimate.status === 'signed' && (estimate.jobId === job.id || estimate.customerId === job.customerId))
}

export function ShowUpCard({ job, highlighted = false, legLabel = '' }: { job: Job; highlighted?: boolean; legLabel?: string }) {
  const { data, patchLocal } = useData()
  const { session } = useSession()
  const save = useSave()
  const [note, setNote] = useState('')
  const [directionsOpen, setDirectionsOpen] = useState(false)
  const customer = data.customers.find((item) => item.id === job.customerId)
  const address = customer ? formatAddress(customer) : ''
  const maps = navigateLinks(address, typeof navigator === 'undefined' ? '' : navigator.userAgent, customer)
  const summary = jobMoney(data, job)
  const signed = jobIsSigned(data, job)
  const chip = showUpChip({ status: job.status, signed, paid: summary.state === 'paid' })
  const photos = data.photos.filter((photo) => photo.jobId === job.id)
  const hasBefore = photos.some((photo) => photo.kind === 'before')
  const hasAfter = photos.some((photo) => photo.kind === 'after')
  const notes = visitNotes(job.customerNotes, customer?.notes, job.officeNotes)
  const dnd = isDnd(job)
  const call = customer?.phone ? phoneLink(customer.phone, 'tel') : ''
  const text = customer?.phone ? phoneLink(customer.phone, 'sms') : ''
  const sent = Boolean(job.onMyWaySentAt)
  const started = job.status === 'started' || job.status === 'completed'

  async function onMyWay(resend = false) {
    const prev = { status: job.status, onMyWaySentAt: job.onMyWaySentAt }
    if (!resend && job.status === 'scheduled') {
      patchLocal((current) => ({
        ...current,
        jobs: current.jobs.map((item) => (item.id === job.id ? { ...item, status: 'on_my_way' as const, onMyWaySentAt: item.onMyWaySentAt ?? new Date().toISOString() } : item)),
      }))
    }
    const result = await save.run(() => save.post<{ texted: boolean; emailed?: boolean; detail: string }>(`/api/jobs/${job.id}/on-my-way`, { resend }))
    if (result) {
      setNote(result.texted ? '' : result.detail)
    } else if (!resend && prev.status === 'scheduled') {
      patchLocal((current) => ({
        ...current,
        jobs: current.jobs.map((item) => (item.id === job.id ? { ...item, ...prev } : item)),
      }))
    }
  }

  return (
    <article className={highlighted ? 'card stack show-card route-hit' : 'card stack show-card'} id={`show-${job.id}`} data-testid={`show-${job.id}`}>
      <div className="between">
        <strong className="show-time">{formatWindow(job.start, job.end)}</strong>
        <span className={`chip show-${chip.replaceAll(' ', '-').toLowerCase()}`} data-testid={`show-chip-${job.id}`}>{chip}</span>
      </div>
      {job.customerUpdate && <div className="chips"><CustomerStatusChip job={job} /></div>}
      {session?.role !== 'technician' && !job.techId && <span className="chip" data-testid={`unassigned-${job.id}`}>Unassigned</span>}
      <Link to={`/jobs/${job.id}`} className="show-name">{customer?.name ?? 'Customer'}</Link>
      <SignedNotice job={job} compact />
      <p>{address}</p>
      {legLabel && <p className="small" data-testid={`leg-${job.id}`}>{legLabel}</p>}
      {started && <p className="muted">{job.lines.map((line) => line.name).join(', ')}</p>}
      {notes && <p className="show-notes" data-testid={`show-notes-${job.id}`}>{notes}</p>}
      {dnd && session?.role !== 'technician' && <p className="small">Mister Brush - do not text</p>}

      {job.status === 'scheduled' && (
        <button className="btn tap-launch" type="button" data-testid={`on-my-way-${job.id}`} disabled={save.pending} onClick={() => void onMyWay()}>
          On my way
        </button>
      )}
      {job.status === 'on_my_way' && (
        <button className="btn tap-launch" type="button" data-testid={`start-job-${job.id}`} disabled={save.pending} onClick={() => void save.run(() => save.post(`/api/jobs/${job.id}/arrived`, {}))}>
          Start job
        </button>
      )}
      {started && !hasBefore && (
        <Link className="btn tap-launch" to={`/jobs/${job.id}/photos?kind=before`} data-testid={`before-photos-${job.id}`}>Take before photos</Link>
      )}
      {started && (
        <Link className="btn tap-launch" to={`/jobs/${job.id}/items`} data-testid={`estimate-${job.id}`}>Estimate</Link>
      )}
      {started && hasBefore && signed && !hasAfter && summary.state !== 'paid' && (
        <Link className="btn tap-launch" to={`/jobs/${job.id}/photos?kind=after`} data-testid={`after-photos-${job.id}`}>Take after photos</Link>
      )}
      {started && hasBefore && signed && hasAfter && summary.state !== 'paid' && (
        <Link className="btn tap-launch" to={`/jobs/${job.id}/pay`} data-testid={`pay-${job.id}`}>Collect payment</Link>
      )}
      {started && (
        <Link className="btn secondary" to={`/jobs/${job.id}/items`} data-testid={`add-item-${job.id}`}>Add item</Link>
      )}
      {job.status !== 'cancelled' && (
        <Link className="btn secondary" to={`/jobs/${job.id}/photos?kind=${hasBefore && !hasAfter ? 'after' : 'before'}`} data-testid={`add-photos-${job.id}`}>
          {photos.length > 0 ? `Add photos (${photos.length})` : 'Add photos'}
        </Link>
      )}

      {(job.status === 'scheduled' || job.status === 'on_my_way') && (
        <>
          <button className="btn tap-launch secondary" type="button" data-testid={`directions-${job.id}`} onClick={() => setDirectionsOpen(true)}>Directions</button>
          <div className="dir-grid" data-testid={`directions-apps-${job.id}`}>
            <a href={maps.google} target="_blank" rel="noreferrer">Google</a>
            <a href={maps.apple} target="_blank" rel="noreferrer">Apple</a>
            <a href={maps.waze} target="_blank" rel="noreferrer" data-testid={`waze-${job.id}`}>Waze</a>
          </div>
          {directionsOpen && (
            <Sheet title="Directions" onClose={() => setDirectionsOpen(false)}>
              <div className="dir-grid" data-testid={`directions-sheet-${job.id}`}>
                <a href={maps.google} target="_blank" rel="noreferrer">Google</a>
                <a href={maps.apple} target="_blank" rel="noreferrer">Apple</a>
                <a href={maps.waze} target="_blank" rel="noreferrer">Waze</a>
              </div>
            </Sheet>
          )}
        </>
      )}

      {sent && job.onMyWayTexted && job.onMyWaySentAt && (
        <p className="show-sent" data-testid={`text-sent-${job.id}`}>{textSentLabel(job.onMyWaySentAt)}</p>
      )}
      {sent && job.onMyWayEmailed && <p className="show-sent" data-testid={`email-sent-${job.id}`}>Email sent</p>}
      {sent && !job.onMyWayTexted && (
        <p className="show-sent" data-testid={`not-texted-${job.id}`}>{onMyWayNotSentLabel(job.onMyWayTextSkip ?? '', session?.role === 'technician')}</p>
      )}
      {sent && !job.onMyWayEmailed && job.onMyWayEmailSkip && job.onMyWayEmailSkip !== 'Mister Brush' && (
        <p className="small" data-testid={`not-emailed-${job.id}`}>{notSentLine('email', job.onMyWayEmailSkip)}</p>
      )}
      {sent && job.status !== 'completed' && job.status !== 'cancelled' && !dnd && (
        <button className="btn secondary" type="button" data-testid={`send-again-${job.id}`} disabled={save.pending} onClick={() => void onMyWay(true)}>
          {job.onMyWayTexted || job.onMyWayEmailed ? 'Send again' : 'Send text'}
        </button>
      )}
      {note && !note.startsWith('Not texted') && <p className="small">{note}</p>}

      <div className="show-contact">
        {call ? <a href={call} data-testid={`call-${job.id}`}>Call</a> : <span className="disabled" aria-disabled="true">Call</span>}
        {text ? <a href={text} data-testid={`text-${job.id}`}>Text</a> : <span className="disabled" aria-disabled="true">Text</span>}
      </div>
      <ActionError message={save.error} />
    </article>
  )
}
