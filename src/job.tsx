import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { formatAddress, formatDay, formatTime, formatWhen, formatWindow, money, pilotWeekBounds } from '../shared/format.ts'
import { pendingChangeOrder } from '../shared/changeOrders.ts'
import { isDnd, jobMoney, lineAmount } from '../shared/selectors.ts'
import { SETTLED_OUTSIDE_APP, settledOutsideApp } from '../shared/settledHistory.ts'
import { cashHeldBy } from '../shared/cashPay.ts'
import { techShortName } from '../shared/names.ts'
import { seesOwnTechJobs } from '../shared/signIn.ts'
import type { Job } from '../shared/types.ts'
import { api } from './api.ts'
import { useData, useSave } from './data.tsx'
import { useSession } from './session.tsx'
import { SignaturePad } from './signPad.tsx'
import { ActionError, PayChip, Sheet, StatusChip, usePage } from './ui.tsx'
import { jobIsSigned, ShowUpCard } from './showUp.tsx'
import { techHome } from '../shared/homePrivacy.ts'
import { RouteMap, scrollToStop } from './routeMap.tsx'
import { EstimateSheet, type EstimateSheetDocument } from './estimateSheet.tsx'
import { GrowTextarea } from './growText.tsx'
import { customerMessageSkip, navigateLinks, notSentLine, onMyWayNotSentLabel, phoneLink, textSentLabel, visitNotes } from '../shared/showUp.ts'
import { JobWeek } from './jobWeek.tsx'
import { SignedNotice } from './signedNotice.tsx'
import { CustomerStatusChip, CustomerStatusControl } from './customerStatus.tsx'

function useCrewJobs(mode: 'week' | 'today' | 'upcoming' | 'past') {
  const { data } = useData()
  const { session } = useSession()
  let jobs = data.jobs.filter((job) => job.status !== 'cancelled')
  if (seesOwnTechJobs(session)) jobs = jobs.filter((job) => job.techId === session?.techId)
  if (mode === 'week') {
    const window = pilotWeekBounds(data.today)
    jobs = jobs.filter((job) => job.date >= window.start && job.date <= window.end)
  }
  if (mode === 'today') jobs = jobs.filter((job) => job.date === data.today)
  if (mode === 'upcoming') jobs = jobs.filter((job) => job.date > data.today)
  if (mode === 'past') jobs = jobs.filter((job) => job.date < data.today)
  jobs.sort((a, b) => (mode === 'past' ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)) || a.start.localeCompare(b.start))
  return { data, jobs, session }
}

export function JobsHome({ mode }: { mode: 'week' | 'today' | 'upcoming' | 'past' }) {
  const title = mode === 'week' ? 'Week' : mode === 'today' ? 'Today' : mode === 'upcoming' ? 'Upcoming' : 'Past'
  usePage(title)
  const { data, jobs, session } = useCrewJobs(mode)
  const groups = new Map<string, Job[]>()
  for (const job of jobs) {
    const list = groups.get(job.date) ?? []
    list.push(job)
    groups.set(job.date, list)
  }
  const todayJobs = data.jobs
    .filter((job) => job.status !== 'cancelled' && job.date === data.today && (!seesOwnTechJobs(session) || job.techId === session?.techId))
    .sort((a, b) => a.start.localeCompare(b.start))
  const [selectedId, setSelectedId] = useState('')
  const [legs, setLegs] = useState<Record<string, string>>({})
  const [homeDrive, setHomeDrive] = useState('')
  const ownTech = data.techs.find((tech) => tech.id === session?.techId)
  const home = session?.role === 'technician' ? techHome(ownTech) : null

  return (
    <div className="pad stack">
      <nav className="seg" aria-label="Job days">
        <Link to="/week" className={mode === 'week' ? 'active' : ''}>Week</Link>
        <Link to="/today" className={mode === 'today' ? 'active' : ''}>Today</Link>
        <Link to="/upcoming" className={mode === 'upcoming' ? 'active' : ''}>Upcoming</Link>
        <Link to="/past" className={mode === 'past' ? 'active' : ''}>Past</Link>
      </nav>
      {mode === 'week' && <JobWeek />}
      {mode !== 'week' && !seesOwnTechJobs(session) && <p className="muted">Showing every technician. Switch to a tech for one route.</p>}
      {mode === 'today' && (
        <section className="stack" data-testid="today-show-up">
          <h2>Today</h2>
          {todayJobs.length === 0 && <p className="muted">Nothing on the list today.</p>}
          {todayJobs.length > 0 && (
            <RouteMap
              jobs={todayJobs}
              customers={data.customers}
              selectedId={selectedId}
              home={home}
              onSelect={(jobId) => {
                setSelectedId(jobId)
                scrollToStop(jobId, 'show')
              }}
              onLegs={setLegs}
              onHomeDrive={setHomeDrive}
            />
          )}
          {todayJobs.map((job) => <ShowUpCard key={job.id} job={job} highlighted={selectedId === job.id} legLabel={legs[job.id]} />)}
          {homeDrive && <p className="small" data-testid="drive-home">{homeDrive}</p>}
        </section>
      )}
      {jobs.length === 0 && mode !== 'today' && mode !== 'week' && (
        <div className="card">
          <h2>{mode === 'upcoming' ? 'No upcoming jobs.' : 'No past jobs yet.'}</h2>
          <p className="muted">The office can add one from the dispatch board.</p>
        </div>
      )}
      {mode !== 'today' && mode !== 'week' && [...groups.entries()].map(([date, list]) => (
        <section className="stack" key={date}>
          <h2>{formatDay(date)}</h2>
          {list.map((job) => <JobCard key={job.id} job={job} />)}
        </section>
      ))}
      {mode === 'today' && (
        <section className="stack" data-testid="today-week">
          <h2>This week</h2>
          <p className="muted">Monday to Sunday, this week and last week.</p>
          {[...weekGroups(data, session).entries()].map(([date, list]) => (
            <section className="stack" key={date}>
              <h2>{formatDay(date)}</h2>
              {list.map((job) => <JobCard key={job.id} job={job} />)}
            </section>
          ))}
        </section>
      )}
    </div>
  )
}

function weekGroups(data: { jobs: Job[]; today: string }, session: { role: string; techId: string } | null) {
  const window = pilotWeekBounds(data.today)
  let jobs = data.jobs.filter((job) => job.status !== 'cancelled' && job.date >= window.start && job.date <= window.end)
  if (seesOwnTechJobs(session)) jobs = jobs.filter((job) => job.techId === session?.techId)
  jobs.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
  const groups = new Map<string, Job[]>()
  for (const job of jobs) {
    const list = groups.get(job.date) ?? []
    list.push(job)
    groups.set(job.date, list)
  }
  return groups
}

export function JobCard({ job }: { job: Job }) {
  const { data } = useData()
  const { session } = useSession()
  const customer = data.customers.find((item) => item.id === job.customerId)
  const summary = jobMoney(data, job)
  const tech = data.techs.find((item) => item.id === job.techId)
  return (
    <Link to={`/jobs/${job.id}`} className="job-card" data-testid={`job-${job.id}`}>
      <div className="between">
        <span className="job-time">{formatTime(job.start)}</span>
        <strong className="money">{money(summary.price)}</strong>
      </div>
      <strong>{customer?.name ?? 'Customer'}</strong>
      <p className="muted">{customer?.neighborhood} · {job.lines.map((line) => line.name).join(', ')}</p>
      <div className="chips">
        <StatusChip status={job.status} />
        <CustomerStatusChip job={job} />
        <PayChip state={summary.state} label={session?.role === 'dispatcher' ? job.payLabel : cashHeldBy(data, job)} />
        {settledOutsideApp(job, data) && <span className="chip" data-testid={`settled-${job.id}`}>{SETTLED_OUTSIDE_APP}</span>}
        {session?.role !== 'technician' && job.source === 'mister_brush' && <span className="chip badge">Mister Brush - do not text</span>}
        {session?.role !== 'technician' && tech && <span className="chip">{techShortName(tech.name)}</span>}
        {session?.role !== 'technician' && !job.techId && <span className="chip" data-testid={`unassigned-${job.id}`}>Unassigned</span>}
      </div>
    </Link>
  )
}

export function JobDetail() {
  usePage('Job', true)
  const { id = '' } = useParams()
  const { data, reload, patchLocal } = useData()
  const { session } = useSession()
  const save = useSave()
  const [linkNote, setLinkNote] = useState('')
  const [textNote, setTextNote] = useState('')
  const [stepSaving, setStepSaving] = useState(false)
  const [stepError, setStepError] = useState<string | null>(null)
  const [directionsOpen, setDirectionsOpen] = useState(false)
  const job = data.jobs.find((item) => item.id === id)
  const summary = job ? jobMoney(data, job) : null
  const openBalance = summary?.balance ?? 0
  const payState = summary?.state ?? ''
  useEffect(() => {
    if (payState === 'paid' || openBalance <= 0) return
    const timer = window.setInterval(() => { void reload({ quiet: true }) }, 4000)
    return () => window.clearInterval(timer)
  }, [reload, openBalance, payState])
  const waitingForSignature = Boolean(job?.estimateSignToken) && job?.estimateRemoteStatus !== 'approved' && !(job?.paySignedAt && job?.paySignName)
  const signatureJobId = job?.id ?? ''
  useEffect(() => {
    if (!waitingForSignature || !signatureJobId) return
    const check = () => {
      if (document.visibilityState !== 'visible') return
      void save.run(() => save.post(`/api/jobs/${signatureJobId}/estimate-status`, {}))
    }
    check()
    // Keep checking while the job is open, so a remote signature shows up without reopening the job.
    const timer = window.setInterval(check, 15_000)
    return () => window.clearInterval(timer)
  }, [waitingForSignature, signatureJobId])
  if (!job || !summary) return <div className="pad"><h1>That job isn’t in the sample data.</h1></div>
  const customer = data.customers.find((item) => item.id === job.customerId)
  const address = customer ? formatAddress(customer) : ''
  const maps = navigateLinks(address, typeof navigator === 'undefined' ? '' : navigator.userAgent, customer?.geocodeApproximate ? undefined : customer)
  const dnd = isDnd(job)
  const officeMb = session?.role === 'office' && job.source === 'mister_brush'
  const photos = data.photos.filter((photo) => photo.jobId === job.id)
  const beforeCount = photos.filter((photo) => photo.kind === 'before').length
  const afterCount = photos.filter((photo) => photo.kind === 'after').length
  const hasBefore = beforeCount > 0
  const hasAfter = afterCount > 0
  const activeJob = job.status !== 'cancelled'
  const signed = jobIsSigned(data, job)
  const pendingOrder = pendingChangeOrder(data, job.id)
  const started = job.status === 'started' || job.status === 'completed'
  const notes = visitNotes(job.customerNotes, customer?.notes, job.officeNotes)
  const call = customer?.phone ? phoneLink(customer.phone, 'tel') : ''
  const text = customer?.phone ? phoneLink(customer.phone, 'sms') : ''
  const showDirections = job.status === 'scheduled' || job.status === 'on_my_way'
  const showEstimate = true
  const showSigning = started && hasBefore && !signed
  const showAfter = started && signed && !hasAfter
  const showPay = started && signed && hasAfter && summary.balance > 0 && summary.state !== 'pending' && !pendingOrder

  /** Move the job to the next step on screen right away, then save. Undo on screen if the save fails. */
  async function runStep<T>(optimistic: Partial<Job> | null, call: () => Promise<T>): Promise<T | null> {
    const before = job ? { status: job.status, onMyWaySentAt: job.onMyWaySentAt, arrivedAt: job.arrivedAt, completedAt: job.completedAt } : null
    setStepError(null)
    setStepSaving(true)
    if (optimistic && job) {
      const jobId = job.id
      patchLocal((current) => ({ ...current, jobs: current.jobs.map((item) => (item.id === jobId ? { ...item, ...optimistic } : item)) }))
    }
    try {
      const result = await call()
      void reload({ force: true, quiet: true })
      return result
    } catch (err) {
      if (optimistic && before && job) {
        const jobId = job.id
        patchLocal((current) => ({ ...current, jobs: current.jobs.map((item) => (item.id === jobId ? { ...item, ...before } : item)) }))
      }
      setStepError(err instanceof Error ? err.message : 'Could not save.')
      void reload({ force: true, quiet: true })
      return null
    } finally {
      setStepSaving(false)
    }
  }

  async function onMyWay(resend = false) {
    const optimistic = !resend && job?.status === 'scheduled' ? { status: 'on_my_way' as const, onMyWaySentAt: new Date().toISOString() } : null
    const result = await runStep(optimistic, () => save.post<{ texted: boolean; emailed?: boolean; detail: string; pending?: boolean }>(`/api/jobs/${job!.id}/on-my-way`, { resend }))
    if (result && !result.texted && !result.pending) setTextNote(result.detail)
    if (result?.pending) setTextNote('')
  }
  const canResendOnMyWay = Boolean(job.onMyWaySentAt) && job.status !== 'completed' && job.status !== 'cancelled' && !dnd
  const onMyWayLabel = job.onMyWayTexted || job.onMyWayEmailed ? 'Send again' : 'Send text'
  const payLink = data.links.find((entry) => entry.jobId === job.id)
  const payLinkSkip = customerMessageSkip({
    sampleDataOn: data.sampleData,
    customerTexts: data.customerTexts,
    customerLinked: job.customerLinked,
    phone: customer?.phone,
    email: customer?.email,
    dnd,
    misterBrush: job.source === 'mister_brush',
    need: 'phone-or-email',
  })

  return (
    <div className="pad stack" data-testid="job-screen">
      <SignedNotice job={job} />
      <section className="card stack">
        <h2>{customer?.name}</h2>
        <p>{address}</p>
        <p className="muted">{formatWindow(job.start, job.end)}</p>
        {notes && <p className="show-notes" data-testid="job-notes">{notes}</p>}
        {dnd && session?.role === 'office' && <p className="small">{officeMb ? 'Mister Brush - do not text' : 'Do not text'}</p>}
        {settledOutsideApp(job, data) && <p className="chip" data-testid="settled-outside-app">{SETTLED_OUTSIDE_APP}</p>}
        <div className="show-contact">
          {call ? <a href={call} data-testid="job-call">Call</a> : <span className="disabled" aria-disabled="true">Call</span>}
          {text ? <a href={text} data-testid="job-text">Text</a> : <span className="disabled" aria-disabled="true">Text</span>}
        </div>
      </section>

      {job.status === 'scheduled' && (
        <button className="btn tap-launch" type="button" data-testid="on-my-way" disabled={stepSaving} onClick={() => void onMyWay()}>
          On my way
        </button>
      )}
      {job.status === 'on_my_way' && (
        <button className="btn tap-launch" type="button" data-testid="start-job" disabled={stepSaving} onClick={() => void runStep({ status: 'started' }, () => save.post(`/api/jobs/${job.id}/arrived`, {}))}>
          Start job
        </button>
      )}
      {showDirections && (
        <>
          <button className="btn tap-launch secondary" type="button" data-testid="directions" onClick={() => setDirectionsOpen(true)}>Directions</button>
          <div className="dir-grid" data-testid="directions-apps">
            <a href={maps.google} target="_blank" rel="noreferrer" data-testid="directions-google">Google</a>
            <a href={maps.apple} target="_blank" rel="noreferrer" data-testid="directions-apple">Apple</a>
            <a href={maps.waze} target="_blank" rel="noreferrer" data-testid="directions-waze">Waze</a>
          </div>
          {directionsOpen && (
            <Sheet title="Directions" onClose={() => setDirectionsOpen(false)}>
              <div className="dir-grid" data-testid="directions-sheet">
                <a href={maps.google} target="_blank" rel="noreferrer">Google</a>
                <a href={maps.apple} target="_blank" rel="noreferrer">Apple</a>
                <a href={maps.waze} target="_blank" rel="noreferrer">Waze</a>
              </div>
            </Sheet>
          )}
        </>
      )}
      {job.onMyWayPending && <p className="small muted" data-testid="on-my-way-sending">Sending the On my way text and email…</p>}
      {!job.onMyWayPending && job.onMyWaySentAt && job.onMyWayTexted && (
        <p data-testid="text-sent">{textSentLabel(job.onMyWaySentAt)}</p>
      )}
      {job.onMyWaySentAt && job.onMyWayEmailed && <p data-testid="email-sent">Email sent</p>}
      {!job.onMyWayPending && (textNote || (job.onMyWaySentAt && !job.onMyWayTexted)) && (
        <p data-testid="not-texted">{onMyWayNotSentLabel(job.onMyWayTextSkip ?? '', session?.role === 'technician', textNote)}</p>
      )}
      {!job.onMyWayPending && job.onMyWaySentAt && !job.onMyWayEmailed && job.onMyWayEmailSkip && job.onMyWayEmailSkip !== 'Mister Brush' && (
        <p data-testid="not-emailed">{notSentLine('email', job.onMyWayEmailSkip)}</p>
      )}
      {canResendOnMyWay && (
        <button className="btn secondary" type="button" data-testid="send-again" disabled={stepSaving} onClick={() => void onMyWay(true)}>{onMyWayLabel}</button>
      )}

      {started && !hasBefore && (
        <Link className="btn tap-launch" to={`/jobs/${job.id}/photos?kind=before`} data-testid="before-photos">Take before photos</Link>
      )}
      {showEstimate && !signed && <span className="chip badge" data-testid="estimate-not-signed">Estimate not signed yet</span>}
      {showEstimate && (
        <section className="card stack" data-testid="job-estimate">
          <strong>Estimate</strong>
          {job.lines.map((line) => (
            <div key={line.id} data-testid={`job-line-${line.id}`}>
              <div className="between">
                <span>{line.name} · qty {line.quantity || 1}</span>
                <span className="money">{money(lineAmount(line))}</span>
              </div>
              {line.description ? <p className="small muted keep-lines" data-testid={`job-line-description-${line.id}`}>{line.description}</p> : null}
            </div>
          ))}
          <Link className="btn" to={`/jobs/${job.id}/items`} data-testid="add-item">Add item</Link>
          <Link className="btn secondary" to={`/jobs/${job.id}/items`} data-testid="edit-price">Edit price</Link>
          <Link className="btn secondary" to={`/jobs/${job.id}/send?kind=estimate`} data-testid="view-estimate">View estimate</Link>
          {!signed && <Link className="btn" to={`/jobs/${job.id}/send?kind=estimate`} data-testid="send-estimate">Send estimate</Link>}
        </section>
      )}
      {activeJob && (
        <section className="card stack" data-testid="job-photos">
          <div className="between">
            <strong>Photos</strong>
            <span className="small muted" data-testid="job-photos-count">Before: {beforeCount} · After: {afterCount}</span>
          </div>
          <Link className="btn secondary" to={`/jobs/${job.id}/photos?kind=before`} data-testid="add-before-photos">
            {beforeCount > 0 ? 'Add more before photos' : 'Add before photos'}
          </Link>
          <Link className="btn secondary" to={`/jobs/${job.id}/photos?kind=after`} data-testid="add-after-photos">
            {afterCount > 0 ? 'Add more after photos' : 'Add after photos'}
          </Link>
        </section>
      )}
      {pendingOrder && showEstimate && (
        <section className="card stack" data-testid="change-order-pending">
          <strong>Change order CO{pendingOrder.number} needs a signature</strong>
          <Link className="btn" to={`/jobs/${job.id}/change-order`} data-testid="sign-change-order">Get change order signature</Link>
        </section>
      )}
      {showSigning && !pendingOrder && (
        <Link className="btn tap-launch" to={`/jobs/${job.id}/sign`} data-testid="get-signature-first">Get signature</Link>
      )}
      {showAfter && (
        <Link className="btn tap-launch" to={`/jobs/${job.id}/photos?kind=after`} data-testid="after-photos">Take after photos</Link>
      )}
      {summary.state === 'pending' && showEstimate && (
        <section className="card stack" data-testid="zelle-waiting">
          <strong>Zelle sent, waiting for the office to confirm</strong>
          <p>The job stays unpaid until the office confirms the deposit.</p>
        </section>
      )}
      {job.status === 'started' && (
        <button
          className="btn tap-launch"
          type="button"
          data-testid="mark-job-complete"
          disabled={stepSaving}
          onClick={() => void runStep({ status: 'completed' }, () => save.post(`/api/jobs/${job.id}/status`, { status: 'completed' }))}
        >
          Mark job complete
        </button>
      )}
      {summary.state === 'paid' && !pendingOrder && (
        <section className="card stack" data-testid="paid-send-invoice">
          <strong>{cashHeldBy(data, job) ?? 'Payment received'}</strong>
          <p>Preview the paid invoice with the before and after photos, then press Send. Nothing is sent until you do.</p>
          <Link className="btn" to={`/jobs/${job.id}/send?kind=invoice`}>Send invoice and photos</Link>
          <SendReviewButton jobId={job.id} />
        </section>
      )}
      {showPay && (
        <section className="stack" data-testid="job-pay-actions">
          <Link className="btn tap-launch" to={`/jobs/${job.id}/tap-stripe`} data-testid="job-tap">Tap to Pay</Link>
          <button
            className="btn"
            type="button"
            data-testid="send-pay-link"
            disabled={save.pending || dnd}
            onClick={() => {
              void save.run(() => save.post<{ detail: string }>(`/api/jobs/${job.id}/pay-link/send`, {})).then((result) => {
                if (result) setLinkNote(result.detail)
              })
            }}
          >
            {payLink && !payLink.sentVia ? 'Send again' : 'Send payment link'}
          </button>
          {(linkNote || (payLink && !payLink.sentVia)) && (
            <p className="small" data-testid="pay-link-note">{linkNote || (payLinkSkip ? `Not texted. ${payLinkSkip}.` : 'Not texted')}</p>
          )}
          {dnd && <p className="small" data-testid="pay-link-skip">{officeMb ? 'Not texted. Mister Brush.' : 'Not texted. Do not disturb.'}</p>}
          <Link className="btn secondary pay-small" to={`/jobs/${job.id}/pay`} data-testid="show-zelle-qr">Zelle</Link>
          <Link className="btn secondary pay-small" to={`/jobs/${job.id}/zelle`} data-testid="zelle-pending-link">Customer sent Zelle</Link>
          <Link className="btn secondary pay-small" to={`/jobs/${job.id}/cash`} data-testid="job-cash">Cash</Link>
        </section>
      )}
      {stepSaving && <p className="small muted" data-testid="step-saving" role="status">Saving…</p>}
      <CustomerStatusControl job={job} />
      <ActionError message={stepError} />
      <ActionError message={save.error} />
    </div>
  )
}

export function NotesPage() {
  usePage('Notes', true)
  const { id = '' } = useParams()
  const { data } = useData()
  const { session } = useSession()
  const save = useSave()
  const job = data.jobs.find((item) => item.id === id)
  const [customerNotes, setCustomerNotes] = useState(job?.customerNotes ?? '')
  const [officeNotes, setOfficeNotes] = useState(job?.officeNotes ?? '')
  useEffect(() => {
    setCustomerNotes(job?.customerNotes ?? '')
    setOfficeNotes(job?.officeNotes ?? '')
  }, [id, job?.customerNotes, job?.officeNotes])
  if (!job) return <div className="pad">Job not found.</div>
  return (
    <form
      className="pad stack"
      onSubmit={(event) => {
        event.preventDefault()
          void save.run(() => save.patch(`/api/jobs/${job.id}`, session?.role === 'technician' ? { customerNotes } : { customerNotes, officeNotes }))
      }}
    >
      <label className="field">Note for the visit
        <GrowTextarea data-testid="visit-note" value={customerNotes} onChange={(event) => setCustomerNotes(event.target.value)} />
      </label>
      {session?.role !== 'technician' && (
        <label className="field">Office note
          <GrowTextarea data-testid="office-note" value={officeNotes} onChange={(event) => setOfficeNotes(event.target.value)} />
        </label>
      )}
      <ActionError message={save.error} />
      <button className="btn" type="submit" disabled={save.pending}>Save notes</button>
    </form>
  )
}

export function PhotosPage() {
  usePage('Photos', true)
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const { data } = useData()
  const save = useSave()
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<string | null>(null)
  const job = data.jobs.find((item) => item.id === id)
  const cancelled = job?.status === 'cancelled'
  const photos = data.photos.filter((photo) => photo.jobId === id)
  const beforeCount = photos.filter((photo) => photo.kind === 'before').length
  const afterCount = photos.filter((photo) => photo.kind === 'after').length
  const focus = params.get('kind') === 'after' ? 'after' : 'before'

  async function onFiles(kind: 'before' | 'after', fileList: FileList | null) {
    const files = Array.from(fileList ?? [])
    if (files.length === 0) return
    setError(null)
    const label = kind === 'before' ? 'Before' : 'After'
    let failed = 0
    for (let i = 0; i < files.length; i += 1) {
      if (files.length > 1) setProgress(`Uploading photo ${i + 1} of ${files.length}…`)
      try {
        const dataUrl = await compress(files[i])
        const saved = await save.run(() => save.post(`/api/jobs/${id}/photos`, { kind, label, dataUrl }))
        if (!saved) failed += 1
      } catch {
        failed += 1
      }
    }
    setProgress(null)
    if (failed > 0) {
      setError(failed === 1 ? 'Could not read that photo.' : `Could not upload ${failed} of ${files.length} photos.`)
    }
  }

  return (
    <div className="pad stack" data-testid="photos-page">
      {cancelled ? (
        <p className="muted" data-testid="photos-cancelled">Cancelled jobs cannot add new photos.</p>
      ) : (
        <>
      <section className="card stack" data-testid="before-photos-section">
        <div className="between">
          <strong>Before photos</strong>
          <span className="small muted" data-testid="before-photos-count">{beforeCount}</span>
        </div>
        <label className={focus === 'before' ? 'btn tap-launch' : 'btn'} data-testid="take-before-photo">
          Take photo
          <input
            hidden
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(event) => {
              void onFiles('before', event.target.files)
              event.target.value = ''
            }}
          />
        </label>
        <label className={focus === 'before' ? 'btn tap-launch secondary' : 'btn secondary'} data-testid="upload-before-photo">
          Upload from gallery
          <input
            hidden
            type="file"
            accept="image/*"
            multiple
            onChange={(event) => {
              void onFiles('before', event.target.files)
              event.target.value = ''
            }}
          />
        </label>
      </section>
      <section className="card stack" data-testid="after-photos-section">
        <div className="between">
          <strong>After photos</strong>
          <span className="small muted" data-testid="after-photos-count">{afterCount}</span>
        </div>
        <label className={focus === 'after' ? 'btn tap-launch' : 'btn'} data-testid="take-after-photo">
          Take photo
          <input
            hidden
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(event) => {
              void onFiles('after', event.target.files)
              event.target.value = ''
            }}
          />
        </label>
        <label className={focus === 'after' ? 'btn tap-launch secondary' : 'btn secondary'} data-testid="upload-after-photo">
          Upload from gallery
          <input
            hidden
            type="file"
            accept="image/*"
            multiple
            onChange={(event) => {
              void onFiles('after', event.target.files)
              event.target.value = ''
            }}
          />
        </label>
      </section>
        </>
      )}
      {progress && <p className="small muted" data-testid="photo-progress">{progress}</p>}
      <ActionError message={error || save.error} />
      <Link className="btn secondary" to={`/jobs/${id}`}>Back to the job</Link>
      {photos.length === 0 && <p className="muted">No photos yet. A before and an after help the office.</p>}
      <div className="photo-grid">
        {photos.map((photo) => (
          <figure key={photo.id} style={{ margin: 0 }}>
            <img src={photo.dataUrl} alt={`${photo.kind} ${photo.label}`} />
            <figcaption className="small">{photo.kind} · {photo.label}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  )
}

type DocumentPreview = {
  fileName: string
  pdfBase64: string
  labels: string[]
  message: string
  dnd: boolean
  prior: { channel: string; status: string; messageId: string }[]
  sendArmed: boolean
  signUrl?: string
  document?: EstimateSheetDocument
}

export function SignJobPage() {
  usePage('Sign estimate', true)
  const { id = '' } = useParams()
  const { data } = useData()
  const save = useSave()
  const navigate = useNavigate()
  const job = data.jobs.find((item) => item.id === id)
  const [name, setName] = useState('')
  const [signature, setSignature] = useState('')
  if (!job) return <div className="pad">Job not found.</div>
  const customer = data.customers.find((item) => item.id === job.customerId)
  return (
    <div className="pad stack" data-testid="sign-job">
      <h2>Sign the estimate</h2>
      <p>{customer?.name}</p>
      <p>The customer needs to sign the estimate first. Payment stays locked until this signature is saved.</p>
      <SignaturePad onChange={setSignature} />
      <label className="field">Type the customer name
        <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
      </label>
      <ActionError message={save.error} />
      <button
        className="btn"
        type="button"
        data-testid="save-job-signature"
        disabled={save.pending || !name.trim() || !signature.startsWith('data:image/')}
        onClick={() => {
          void save.run(() => save.post(`/api/jobs/${job.id}/sign`, { signatureName: name, signatureDataUrl: signature })).then((result) => {
            if (result) navigate(`/jobs/${job.id}/pay`)
          })
        }}
      >
        Save signature
      </button>
    </div>
  )
}

export function SendDocumentPage() {
  usePage('Send document', true)
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const kind = params.get('kind') === 'estimate' ? 'estimate' : 'invoice'
  const estimateId = params.get('estimate') ?? ''
  const { session } = useSession()
  const save = useSave()
  const [preview, setPreview] = useState<DocumentPreview | null>(null)
  const [message, setMessage] = useState('')
  const [confirm, setConfirm] = useState('')
  const [resend, setResend] = useState(false)
  const [sent, setSent] = useState('')
  const title = kind === 'estimate' ? 'Send estimate with photos' : 'Send invoice and photos'

  useEffect(() => {
    const query = new URLSearchParams({ kind })
    if (estimateId) query.set('estimateId', estimateId)
    void api<DocumentPreview>(`/api/jobs/${id}/document?${query}`)
      .then((body) => {
        setPreview(body)
        setMessage(body.message)
      })
      .catch((error: unknown) => setSent(error instanceof Error ? error.message : 'Could not build the PDF.'))
  }, [id, kind, estimateId])

  if (!preview) return <div className="pad">{sent || 'Building the PDF…'}</div>
  return (
    <div className="pad stack" data-testid="send-document">
      <h2>{title}</h2>
      <p className="muted">{kind === 'estimate' ? 'The customer signs on estimates.expressairsolutions.com. This preview is the same estimate the PDF uses, with each item description and the job photos.' : 'The invoice uses the same layout, with each item description and the before and after photos.'}</p>
      {preview.signUrl && <p data-testid="estimate-sign-url">{preview.signUrl}</p>}
      <p data-testid="document-file">{preview.fileName}</p>
      {preview.labels.map((label) => <p key={label} data-testid="photo-page-label">{label}</p>)}
      {preview.document ? <EstimateSheet document={preview.document} /> : null}
      <a className="btn secondary" data-testid="document-preview" download={preview.fileName} href={`data:application/pdf;base64,${preview.pdfBase64}`}>Download PDF</a>
      <label className="field">Message
        <GrowTextarea data-testid="document-message" value={message} onChange={(event) => setMessage(event.target.value)} />
      </label>
      <p className="small muted">From (470) 470-4078 and support@expressairsolutions.com. Nothing is sent until you press Send.</p>
      {preview.dnd && (
        <p className="error" data-testid="dnd-warning">{session?.role === 'technician' ? 'Do not text this customer. Type SEND to send while on site.' : 'Mister Brush / do not text. Type SEND to send while on site.'}</p>
      )}
      {preview.dnd && (
        <label className="field">Type SEND
          <input data-testid="dnd-confirm" value={confirm} onChange={(event) => setConfirm(event.target.value)} />
        </label>
      )}
      {preview.prior.length > 0 && (
        <label className="row">
          <input type="checkbox" data-testid="resend-confirm" checked={resend} onChange={(event) => setResend(event.target.checked)} />
          <span>This was already sent. Confirm before sending it again.</span>
        </label>
      )}
      {!preview.sendArmed && <p className="muted">Sending stays off until HIGHLEVEL_SEND=1. The preview is ready.</p>}
      {preview.prior.map((row) => <p key={`${row.channel}-${row.messageId}`} className="small">Sent by {row.channel}: {row.messageId || 'pending'} · {row.status}</p>)}
      <ActionError message={save.error} />
      {sent && <p className="chip pay-paid" data-testid="document-sent">{sent}</p>}
      <button
        className="btn"
        type="button"
        data-testid="send-document-button"
        disabled={save.pending}
        onClick={() => {
          setSent('')
          void save.run(() => save.post<{ signUrl?: string }>(`/api/jobs/${id}/document/send`, { kind, estimateId, message, confirmSend: confirm, resend })).then((result) => {
            if (result) {
              if (result.signUrl) setPreview((current) => current ? { ...current, signUrl: result.signUrl } : current)
              setSent(kind === 'estimate' ? 'Sent. The estimate signing link was texted and emailed to the customer.' : 'Sent. The PDF is filed on the contact.')
            }
          })
        }}
      >
        Send
      </button>
    </div>
  )
}

function compress(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    const url = URL.createObjectURL(file)
    image.onload = () => {
      const scale = Math.min(1, 1280 / Math.max(image.width, image.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(image.width * scale)
      canvas.height = Math.round(image.height * scale)
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        reject(new Error('Could not read that photo.'))
        return
      }
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      resolve(canvas.toDataURL('image/jpeg', 0.72))
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not read that photo.'))
    }
    image.src = url
  })
}

export function ChatPage() {
  usePage('Internal chat', true)
  const { id = '' } = useParams()
  const { data } = useData()
  const { session } = useSession()
  const save = useSave()
  const [body, setBody] = useState('')
  const messages = data.messages.filter((message) => message.jobId === id)
  return (
    <div className="pad stack">
      <p className="muted">Only the office and the tech see this. The customer does not.</p>
      {messages.length === 0 && <p>No notes in this thread yet.</p>}
      {messages.map((message) => (
        <article key={message.id} className={message.authorName === session?.name ? 'bubble mine' : 'bubble'}>
          <strong>{message.authorName}</strong>
          <p className="keep-lines">{message.body}</p>
          <p className="tiny muted">{formatWhen(message.createdAt)}</p>
        </article>
      ))}
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault()
          const text = body.trim()
          if (!text) return
          void save.run(() => save.post('/api/messages', {
            jobId: id,
            body: text,
            authorName: session?.name ?? 'Technician',
            authorRole: session?.role ?? 'technician',
          })).then((result) => {
            if (result) setBody('')
          })
        }}
      >
        <label className="field">Add a note
          <GrowTextarea value={body} onChange={(event) => setBody(event.target.value)} />
        </label>
        <ActionError message={save.error} />
        <button className="btn" type="submit" disabled={save.pending}>Send to the crew</button>
      </form>
    </div>
  )
}

export function SendReviewButton({ jobId }: { jobId: string }) {
  const { data, reload } = useData()
  const { session } = useSession()
  const save = useSave()
  const [detail, setDetail] = useState('')
  const job = data.jobs.find((item) => item.id === jobId)
  const customer = data.customers.find((item) => item.id === job?.customerId)
  const prior = data.reviews.find((review) => review.jobId === jobId && review.sent)
  if (!job) return null
  if (isDnd(job) && session?.role === 'technician') return null
  if (isDnd(job)) return <p data-testid="review-not-sent">Not sent (Mister Brush/DND)</p>
  const channels = prior?.channels ?? []
  const sentLabel = prior
    ? `Review request sent ✓ ${channels.includes('sms') && channels.includes('email') ? 'text and email' : channels.includes('email') || prior.channel === 'email' ? 'email' : 'text'}`
    : ''
  const skip = customerMessageSkip({
    sampleDataOn: data.sampleData,
    customerTexts: data.customerTexts,
    customerLinked: job.customerLinked,
    phone: customer?.phone,
    email: customer?.email,
    need: 'phone-or-email',
  })
  const failed = Boolean(detail) && !prior
  return (
    <div className="stack">
      <button
        className="btn"
        type="button"
        data-testid="send-review-request"
        disabled={save.pending || Boolean(prior) || job.status !== 'completed'}
        onClick={() => {
          void save.run(() => save.post<{ detail: string; sent: boolean }>(`/api/reviews`, { jobId })).then((result) => {
            if (!result) return
            setDetail(result.detail)
            void reload()
          })
        }}
      >
        {prior ? sentLabel : failed ? 'Send again' : 'Send review request'}
      </button>
      {!prior && (detail || skip) && <p className="small" data-testid="review-send-note">{detail || `Not sent. ${skip}.`}</p>}
      <ActionError message={save.error} />
    </div>
  )
}

export function ReviewPage() {
  usePage('Review', true)
  const { id = '' } = useParams()
  const { data } = useData()
  const job = data.jobs.find((item) => item.id === id)
  if (!job) return <div className="pad">Job not found.</div>
  return (
    <div className="pad stack" data-testid="review-page">
      {job.status !== 'completed' && <p className="muted">Finish the job before asking.</p>}
      <SendReviewButton jobId={job.id} />
    </div>
  )
}
