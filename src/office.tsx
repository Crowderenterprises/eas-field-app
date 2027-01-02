import { JobDetailsCue, OpenJobArticle } from './jobCardOpen.tsx'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BRAND, PAYMENT_POLICY } from '../shared/brand.ts'
import { addDays, formatDay, formatTime, money, round2, weekdayShort } from '../shared/format.ts'
import { isMaterialsCategory, techIdForZip } from '../shared/payRules.ts'
import { dashboard, jobMoney, jobPrice, payoutBreakdown, settlementReport, techStatement } from '../shared/selectors.ts'
import { jobPayCode } from '../shared/jobNumber.ts'
import { SETTLED_OUTSIDE_APP, settledOutsideApp } from '../shared/settledHistory.ts'
import { payoutDateForWeek, payoutWeekdayLabel, settlementWeek } from '../shared/payout.ts'
import { cashHeldBy } from '../shared/cashPay.ts'
import { techShortName } from '../shared/names.ts'
import type { Job, JobSource, JobStatus, Tech } from '../shared/types.ts'
import { useData, useSave } from './data.tsx'
import { ActivityFeed } from './activityFeed.tsx'
import { SignedNotice } from './signedNotice.tsx'
import { useSession } from './session.tsx'
import { PriceList, Statement } from './extras.tsx'
import { CustomerSearch } from './customers.tsx'
import { DecimalInput, QuantityField } from './numberField.tsx'
import { commitLinePrice } from '../shared/numberField.ts'
import { ThemeSwitch } from './theme.tsx'
import { api, patch } from './api.ts'
import { ActionError, PayChip, Sheet, SignOutCard, StatusChip, usePage } from './ui.tsx'
import { GoogleAllow } from './admin.tsx'
import { GrowTextarea } from './growText.tsx'
import { CUSTOM_PENDING_MESSAGE, CustomItemPicker, type CustomItem } from './customItem.tsx'
import { CustomerStatusChip, CustomerStatusControl, CustomerStatusFilter } from './customerStatus.tsx'
import { jobIsSigned } from './showUp.tsx'
import { techAssignable, techShowsOnDispatch } from '../shared/dispatchBoard.ts'

const AREAS = [
  { name: 'Buckhead', lat: 33.84, lng: -84.38 },
  { name: 'Midtown', lat: 33.78, lng: -84.38 },
  { name: 'Decatur', lat: 33.77, lng: -84.3 },
  { name: 'East Atlanta', lat: 33.74, lng: -84.35 },
  { name: 'West End', lat: 33.74, lng: -84.42 },
  { name: 'Sandy Springs', lat: 33.93, lng: -84.37 },
  { name: 'College Park', lat: 33.65, lng: -84.45 },
  { name: 'Grant Park', lat: 33.74, lng: -84.37 },
  { name: 'Kirkwood', lat: 33.75, lng: -84.33 },
  { name: 'Brookhaven', lat: 33.86, lng: -84.34 },
  { name: 'Smyrna', lat: 33.88, lng: -84.51 },
]

export function Dashboard() {
  usePage('Dashboard')
  const { data } = useData()
  const board = dashboard(data, data.today)
  const max = Math.max(1, ...board.days.map((day) => day.jobs))
  const attention = data.jobs.filter((job) => job.status === 'completed' && jobMoney(data, job).balance > 0 && jobMoney(data, job).state !== 'unknown')
  const unknownPay = data.jobs.filter((job) => job.status === 'completed' && jobMoney(data, job).state === 'unknown')
  const unassigned = data.jobs.filter((job) => job.status !== 'cancelled' && job.date === data.today && !job.techId)
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <div>
        <h1>This week</h1>
        <p className="muted">{formatDay(board.weekStart)} – {formatDay(board.weekEnd)} · sample dollars</p>
      </div>
      <CustomerSearch compact />
      <section className="stats">
        <article className="stat"><span>Jobs this week</span><b>{board.jobsThisWeek}</b></article>
        <article className="stat"><span>Revenue</span><b className="money">{money(board.revenue)}</b></article>
        <article className="stat"><span>Unpaid</span><b className="money">{money(board.unpaid)}</b></article>
        <article className="stat"><span>Zelle to confirm</span><b>{board.zelleWaiting}</b></article>
      </section>
      <section className="card stack">
        <h2>Jobs by day</h2>
        <div className="bars" aria-label="Jobs by day this week">
          {board.days.map((day) => (
            <div className="bar-col" key={day.date}>
              <div className="bar" style={{ height: `${Math.max(8, (day.jobs / max) * 110)}px` }} title={`${day.jobs} jobs`} />
              <span>{day.label}</span>
            </div>
          ))}
        </div>
        <p className="small muted">Bar height is the number of jobs. Tips this week {money(board.tips)}. Mister Brush owed {money(board.misterBrushOwed)}. Booked {money(board.booked)}.</p>
      </section>
      <section className="stack">
        <h2>Needs a look</h2>
        {unassigned.map((job) => <JobLine key={job.id} job={job} note="Unassigned today" />)}
        {attention.map((job) => <JobLine key={job.id} job={job} note={jobMoney(data, job).state === 'pending' ? 'Zelle waiting' : 'Still unpaid'} />)}
        {unknownPay.map((job) => <JobLine key={job.id} job={job} note="payment unknown (imported)" />)}
        {attention.length === 0 && unknownPay.length === 0 && unassigned.length === 0 && <p className="muted">Nothing is waiting.</p>}
      </section>
    </div>
  )
}

function JobLine({ job, note }: { job: Job; note: string }) {
  const { data } = useData()
  const customer = data.customers.find((item) => item.id === job.customerId)
  return (
    <Link className="card job-open-card" to={`/office/jobs/${job.id}`}>
      <div className="between"><strong>{customer?.name}</strong><span className="job-card-title"><span>{note}</span><JobDetailsCue /></span></div>
      <p className="muted">{formatDay(job.date, false)} · {formatTime(job.start)} · {money(jobPrice(job))}</p>
    </Link>
  )
}

const TeamLiveMap = lazy(() => import('./teamLiveMap.tsx').then((module) => ({ default: module.TeamLiveMap })))

export function Dispatch() {
  usePage('Dispatch')
  const { data, patchLocal, reload } = useData()
  const { session } = useSession()
  const dispatcher = session?.role === 'dispatcher'
  const [params, setParams] = useSearchParams()
  const date = params.get('date') || data.today
  const [over, setOver] = useState<string | null>(null)
  const [filter, setFilter] = useState('all')
  const [assigning, setAssigning] = useState<Record<string, boolean>>({})
  const save = useSave()
  const jobs = data.jobs.filter((job) => job.status !== 'cancelled' && job.date === date).sort((a, b) => a.start.localeCompare(b.start))
  const columns = [{ id: '', name: 'Unassigned', color: '#526879' }, ...data.techs.filter((tech) => techShowsOnDispatch(tech, jobs)).map((tech) => ({ id: tech.id, name: tech.name, color: tech.color }))]
  const week = Array.from({ length: 7 }, (_, index) => addDays(date, index - 3))

  async function assign(jobId: string, techId: string) {
    const nextTechId = techId || null
    const previous = data.jobs.find((job) => job.id === jobId)?.techId ?? null
    setAssigning((current) => ({ ...current, [jobId]: true }))
    patchLocal((current) => ({
      ...current,
      jobs: current.jobs.map((job) => (job.id === jobId ? { ...job, techId: nextTechId } : job)),
    }))
    try {
      const updated = await save.run(() => save.patch<Job>(`/api/jobs/${jobId}`, { techId: nextTechId }), jobId)
      if (!updated) {
        patchLocal((current) => ({
          ...current,
          jobs: current.jobs.map((job) => (job.id === jobId ? { ...job, techId: previous } : job)),
        }))
        void reload({ force: true, quiet: true })
      }
    } finally {
      setAssigning((current) => {
        const next = { ...current }
        delete next[jobId]
        return next
      })
    }
  }

  function move(next: string) {
    const copy = new URLSearchParams(params)
    copy.set('date', next)
    setParams(copy)
  }

  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <div className="between">
        <h1>Dispatch</h1>
        <Link className="btn inline" to={`/office/jobs/new?date=${date}`}>New job</Link>
      </div>
      <div className="chips" data-testid="dispatch-week">
        {week.map((day) => (
          <button key={day} type="button" className={day === date ? 'chip selected' : 'chip'} onClick={() => move(day)}>
            {formatDay(day, false)} · {data.jobs.filter((job) => job.status !== 'cancelled' && job.date === day).length}
          </button>
        ))}
      </div>
      <div className="between">
        <button className="btn secondary inline" type="button" onClick={() => move(addDays(date, -1))}>Previous</button>
        <strong>{formatDay(date)}</strong>
        <button className="btn secondary inline" type="button" onClick={() => move(addDays(date, 1))}>Next</button>
      </div>
      {(session?.role === 'owner' || session?.role === 'dispatcher') && (
        <Suspense fallback={<div className="card muted">Loading team live map…</div>}>
          <TeamLiveMap />
        </Suspense>
      )}
      <div className="chips phone-only">
        <button type="button" className="chip" onClick={() => setFilter('all')}>All</button>
        {columns.map((column) => (
          <button key={column.id || 'none'} type="button" className="chip" onClick={() => setFilter(column.id || 'none')}>{techShortName(column.name, 'Unassigned')}</button>
        ))}
      </div>
      <div className="board" data-testid="dispatch-board">
        {columns.map((column) => {
          const list = jobs.filter((job) => (job.techId ?? '') === column.id)
          const visible = filter === 'all' || filter === (column.id || 'none')
          return (
            <section
              key={column.id || 'none'}
              className={`column ${over === column.id ? 'over' : ''} ${visible ? '' : 'desk-only'}`}
              onDragOver={(event) => { event.preventDefault(); setOver(column.id) }}
              onDragLeave={() => setOver(null)}
              onDrop={(event) => {
                event.preventDefault()
                setOver(null)
                const jobId = event.dataTransfer.getData('text/plain')
                if (jobId) assign(jobId, column.id)
              }}
            >
              <header className="between">
                <strong><span className="dot" style={{ background: column.color, display: 'inline-block', marginRight: 6 }} />{column.name}</strong>
                <span className="muted">{list.length}</span>
              </header>
              {list.map((job) => <DispatchCard key={job.id} job={job} onAssign={assign} saving={Boolean(assigning[job.id])} error={save.errorFor(job.id)} />)}
              {list.length === 0 && <p className="muted small">Drop a job here.</p>}
            </section>
          )
        })}
      </div>
      {dispatcher && <SignOutCard />}
    </div>
  )
}

function DispatchCard({ job, onAssign, saving, error }: { job: Job; onAssign: (jobId: string, techId: string) => void; saving?: boolean; error?: string | null }) {
  const { data } = useData()
  const { session } = useSession()
  const customer = data.customers.find((item) => item.id === job.customerId)
  const summary = session?.role === 'dispatcher' ? null : jobMoney(data, job)
  const [picking, setPicking] = useState(false)
  const [drives, setDrives] = useState<{ techId: string; hint: string }[]>([])
  const assigned = data.techs.find((tech) => tech.id === job.techId)
  return (
    <OpenJobArticle to={"/office/jobs/" + job.id} className="card" style={{ marginBottom: 8 }} draggable onDragStart={(event) => event.dataTransfer.setData('text/plain', job.id)}>
      <Link to={`/office/jobs/${job.id}`}>
        <span className="job-card-title"><strong>{formatTime(job.start)} · {customer?.name}</strong><JobDetailsCue /></span>
        <p className="muted">{job.lines.map((line) => line.name).join(', ')}</p>
      </Link>
      <div className="chips" style={{ margin: '6px 0' }}>
        <StatusChip status={job.status} />
        <CustomerStatusChip job={job} />
        {job.payLabel ? <span className="chip">{job.payLabel}</span> : summary ? <PayChip state={summary.state} label={cashHeldBy(data, job)} /> : null}
        {settledOutsideApp(job, data) && <span className="chip" data-testid={`settled-${job.id}`}>{SETTLED_OUTSIDE_APP}</span>}
        {job.source === 'mister_brush' && <span className="chip badge">Mister Brush - do not text</span>}
      </div>
      <button
        className="btn secondary"
        type="button"
        data-testid={`assign-${job.id}`}
        onClick={() => {
          setPicking(true)
          void api<{ techs: { techId: string; hint: string }[] }>(`/api/office/assign-hints?jobId=${encodeURIComponent(job.id)}`)
            .then((body) => setDrives(body.techs))
            .catch(() => setDrives([]))
        }}
      >
        {saving ? 'Saving…' : assigned ? `Assigned · ${assigned.name}` : 'Assign'}
      </button>
      {picking && (
        <Sheet title="Assign technician" onClose={() => setPicking(false)}>
          <div className="stack" data-testid={`assign-picker-${job.id}`}>
            <button className="choice" type="button" onClick={() => { onAssign(job.id, ''); setPicking(false) }}>Unassigned</button>
            {data.techs.filter((tech) => techAssignable(tech, job.techId)).map((tech) => {
              const drive = drives.find((entry) => entry.techId === tech.id)
              return (
                <button
                  key={tech.id}
                  className="choice"
                  type="button"
                  data-testid={`assign-tech-${job.id}-${tech.id}`}
                  onClick={() => { onAssign(job.id, tech.id); setPicking(false) }}
                >
                  <span className="dot" style={{ background: tech.color }} />
                  <span>
                    <strong>{tech.name}</strong>
                    {drive?.hint ? <span className="muted"> · {drive.hint} from home</span> : null}
                  </span>
                </button>
              )
            })}
          </div>
        </Sheet>
      )}
      <ActionError message={error} />
    </OpenJobArticle>
  )
}

type LineDraft = { id?: string; catalogId: string | null; name: string; description: string; price: number; quantity: number; partsMaterials: boolean }

function DispatchJob() {
  usePage('Job')
  const { id } = useParams()
  const { data } = useData()
  const save = useSave()
  const job = data.jobs.find((item) => item.id === id)
  const customer = data.customers.find((item) => item.id === job?.customerId)
  const [date, setDate] = useState(job?.date ?? data.today)
  const [start, setStart] = useState(job?.start ?? '09:00')
  const [end, setEnd] = useState(job?.end ?? '11:00')
  const [techId, setTechId] = useState(job?.techId ?? '')
  const [customerId, setCustomerId] = useState(job?.customerId ?? '')
  const [customerNotes, setCustomerNotes] = useState(job?.customerNotes ?? '')
  const [officeNotes, setOfficeNotes] = useState(job?.officeNotes ?? '')
  const [savedNote, setSavedNote] = useState('')
  useEffect(() => {
    if (!job) return
    setDate(job.date)
    setStart(job.start)
    setEnd(job.end)
    setTechId(job.techId ?? '')
    setCustomerId(job.customerId)
    setCustomerNotes(job.customerNotes ?? '')
    setOfficeNotes(job.officeNotes ?? '')
  }, [job?.id, job?.date, job?.start, job?.end, job?.techId, job?.customerId, job?.customerNotes, job?.officeNotes])
  if (!job || !customer) return <div className="pad">Job not found.</div>
  return (
    <form
      className="stack"
      style={{ marginTop: 16 }}
      data-testid="dispatcher-job"
      onSubmit={(event) => {
        event.preventDefault()
        setSavedNote('')
        void save.run(() => save.patch(`/api/jobs/${job.id}`, { date, start, end, techId: techId || null, customerId, customerNotes, officeNotes }), job.id)
          .then((result) => { if (result) setSavedNote('Saved.') })
      }}
    >
      <h1>{customer.name}</h1>
      <SignedNotice job={job} />
      <p>{customer.phone}</p>
      <p>{customer.line1}, {customer.city} {customer.zip}</p>
      <div className="chips">
        <StatusChip status={job.status} />
        {job.payLabel && <span className="chip">{job.payLabel}</span>}
      </div>
      <CustomerStatusControl job={job} />
      <p>{job.lines.map((line) => line.name).join(', ')}</p>
      {job.lines.map((line) => line.description ? <p key={line.id} className="small muted keep-lines">{line.description}</p> : null)}
      <label className="field">Customer
        <select value={customerId} onChange={(event) => setCustomerId(event.target.value)} data-testid="dispatcher-job-customer">
          {[...data.customers].sort((a, b) => a.name.localeCompare(b.name)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <div className="btn-row">
        <label className="field">Date<input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
        <label className="field">Start<input type="time" value={start} onChange={(event) => setStart(event.target.value)} /></label>
        <label className="field">End<input type="time" value={end} onChange={(event) => setEnd(event.target.value)} /></label>
      </div>
      <TechPickField jobId={job.id} techId={techId} onPick={setTechId} testId="dispatcher-tech" />
      <label className="field">Visit note<GrowTextarea data-testid="dispatcher-visit-note" value={customerNotes} onChange={(event) => setCustomerNotes(event.target.value)} /></label>
      <label className="field">Office note<GrowTextarea data-testid="dispatcher-office-note" value={officeNotes} onChange={(event) => setOfficeNotes(event.target.value)} /></label>
      <ActionError message={save.errorFor(job.id)} />
      {savedNote && <p className="small" data-testid="dispatcher-saved">{savedNote}</p>}
      <button className="btn" type="submit" disabled={save.pending}>{save.pending ? 'Saving…' : 'Save job'}</button>
      <CustomerEditCard customerId={customer.id} />
      <ActivityFeed jobId={job?.id} />
    </form>
  )
}

export function JobForm() {
  const { session } = useSession()
  const { id } = useParams()
  if (session?.role === 'dispatcher') return id ? <DispatchJob /> : <DispatcherNewJob />
  return <OfficeJobForm />
}

export function DispatcherJobs() {
  usePage('Jobs')
  const { data } = useData()
  const [params, setParams] = useSearchParams()
  const [techFilter, setTechFilter] = useState('all')
  const [showPast, setShowPast] = useState(false)
  const [statusFilter, setStatusFilter] = useState('all')
  const weekParam = params.get('week') ?? ''
  const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(weekParam) ? weekParam : mondayOf(data.today)
  const weekEnd = addDays(weekStart, 6)
  const jobs = data.jobs
    .filter((job) => job.status !== 'cancelled' && (statusFilter !== 'all' || (job.date >= weekStart && job.date <= weekEnd)))
    .filter((job) => showPast || job.status !== 'completed' || job.date >= data.today)
    .filter((job) => techFilter === 'all' || (techFilter === 'none' ? !job.techId : job.techId === techFilter))
    .filter((job) => statusFilter === 'all' || job.customerUpdate?.status === statusFilter)
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
  const groups = new Map<string, Job[]>()
  for (const job of jobs) groups.set(job.date, [...(groups.get(job.date) ?? []), job])
  function moveWeek(next: string) {
    const copy = new URLSearchParams(params)
    copy.set('week', next)
    setParams(copy)
  }
  return (
    <div className="stack" style={{ marginTop: 16 }} data-testid="dispatcher-jobs">
      <div className="between">
        <h1>Jobs</h1>
        <div className="btn-row">
          <Link className="btn secondary inline" to="/office/follow-ups" data-testid="jobs-follow-ups-link">Follow-ups</Link>
          <Link className="btn inline" to="/office/jobs/new">New job</Link>
        </div>
      </div>
      <div className="between">
        <button className="btn secondary inline" type="button" data-testid="jobs-prev-week" onClick={() => moveWeek(addDays(weekStart, -7))}>Previous week</button>
        <strong data-testid="jobs-week-range">{formatDay(weekStart, false)} – {formatDay(weekEnd, false)}</strong>
        <button className="btn secondary inline" type="button" data-testid="jobs-next-week" onClick={() => moveWeek(addDays(weekStart, 7))}>Next week</button>
      </div>
      <button className="btn secondary inline" type="button" data-testid="jobs-this-week" onClick={() => moveWeek(mondayOf(data.today))}>This week</button>
      <div className="chips" data-testid="jobs-tech-filter">
        <button type="button" className={techFilter === 'all' ? 'chip selected' : 'chip'} onClick={() => setTechFilter('all')}>All</button>
        <button type="button" className={techFilter === 'none' ? 'chip selected' : 'chip'} onClick={() => setTechFilter('none')}>Unassigned</button>
        {data.techs.filter((tech) => tech.active).map((tech) => (
          <button key={tech.id} type="button" className={techFilter === tech.id ? 'chip selected' : 'chip'} onClick={() => setTechFilter(tech.id)}>
            <span className="dot" style={{ background: tech.color }} /> {techShortName(tech.name)}
          </button>
        ))}
      </div>
      <CustomerStatusFilter value={statusFilter} onChange={setStatusFilter} />
      {statusFilter !== 'all' && <p className="small muted" data-testid="jobs-filter-note">Showing every week.</p>}
      <label className="row">
        <input type="checkbox" checked={showPast} onChange={(event) => setShowPast(event.target.checked)} data-testid="jobs-show-completed" />
        <span>Show completed jobs</span>
      </label>
      {jobs.length === 0 && <p className="muted">No jobs this week.</p>}
      {[...groups.entries()].map(([date, list]) => (
        <section className="stack" key={date}>
          <h2>{formatDay(date)}</h2>
          {list.map((job) => {
            const customer = data.customers.find((item) => item.id === job.customerId)
            const tech = data.techs.find((item) => item.id === job.techId)
            return (
              <Link key={job.id} to={`/office/jobs/${job.id}`} className="card job-open-card" data-testid={`dispatcher-job-card-${job.id}`}>
                <div className="between"><strong>{formatTime(job.start)} · {customer?.name ?? 'Customer'}</strong><span className="job-card-title"><span>{tech ? techShortName(tech.name) : 'Unassigned'}</span><JobDetailsCue /></span></div>
                <p className="muted">{customer?.neighborhood} · {job.lines.map((line) => line.name).join(', ')}</p>
                <SignedNotice job={job} compact />
                <div className="chips">
                  <StatusChip status={job.status} />
                  <CustomerStatusChip job={job} />
                  {job.payLabel && <span className="chip">{job.payLabel}</span>}
                </div>
              </Link>
            )
          })}
        </section>
      ))}
    </div>
  )
}

export function CustomerEditCard({ customerId }: { customerId: string }) {
  const { data, reload } = useData()
  const save = useSave()
  const customer = data.customers.find((item) => item.id === customerId)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState({ name: '', phone: '', email: '', line1: '', city: '', zip: '', notes: '' })
  const [done, setDone] = useState('')
  if (!customer) return null
  if (!open) {
    return (
      <button
        className="btn secondary"
        type="button"
        data-testid={`customer-edit-open-${customer.id}`}
        onClick={() => {
          setDraft({ name: customer.name, phone: customer.phone, email: customer.email ?? '', line1: customer.line1, city: customer.city, zip: customer.zip, notes: customer.notes ?? '' })
          setDone('')
          setOpen(true)
        }}
      >
        Edit customer details
      </button>
    )
  }
  return (
    <div className="card stack" data-testid={`customer-edit-${customer.id}`}>
      <strong>Edit customer</strong>
      <label className="field">Name<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
      <label className="field">Phone<input value={draft.phone} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} /></label>
      <label className="field">Email<input value={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.value })} /></label>
      <label className="field">Street<input value={draft.line1} onChange={(event) => setDraft({ ...draft, line1: event.target.value })} /></label>
      <div className="btn-row">
        <label className="field">City<input value={draft.city} onChange={(event) => setDraft({ ...draft, city: event.target.value })} /></label>
        <label className="field">ZIP<input value={draft.zip} onChange={(event) => setDraft({ ...draft, zip: event.target.value })} /></label>
      </div>
      <label className="field">Notes<GrowTextarea value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} /></label>
      <ActionError message={save.errorFor(`customer-${customer.id}`)} />
      <div className="btn-row">
        <button
          className="btn"
          type="button"
          disabled={save.pending}
          data-testid={`customer-edit-save-${customer.id}`}
          onClick={() => {
            void save.run(() => patch(`/api/customers/${customer.id}`, draft), `customer-${customer.id}`).then(async (result) => {
              if (!result) return
              await reload({ quiet: true })
              setDone('Customer saved.')
              setOpen(false)
            })
          }}
        >
          {save.pending ? 'Saving…' : 'Save customer'}
        </button>
        <button className="btn secondary" type="button" onClick={() => setOpen(false)}>Cancel</button>
      </div>
      {done && <p className="small">{done}</p>}
    </div>
  )
}

function mondayOf(date: string) {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay()
  return addDays(date, -((day + 6) % 7))
}

function DispatcherNewJob() {
  usePage('New job')
  const [params] = useSearchParams()
  const { data } = useData()
  const save = useSave()
  const navigate = useNavigate()
  const [customerId, setCustomerId] = useState('')
  const [date, setDate] = useState(params.get('date') ?? data.today)
  const [start, setStart] = useState('09:00')
  const [end, setEnd] = useState('11:00')
  const [techId, setTechId] = useState('')
  const [catalogIds, setCatalogIds] = useState<string[]>([])
  const [customItems, setCustomItems] = useState<CustomItem[]>([])
  const [customPending, setCustomPending] = useState(false)
  const [customerNotes, setCustomerNotes] = useState('')
  const [officeNotes, setOfficeNotes] = useState('')
  const [fresh, setFresh] = useState({ name: '', phone: '', line1: '', city: 'Atlanta', zip: '' })
  const [error, setError] = useState('')

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError('')
    if (customPending) {
      setError(CUSTOM_PENDING_MESSAGE)
      return
    }
    if (catalogIds.length === 0 && customItems.length === 0) {
      setError('Pick at least one service.')
      return
    }
    let nextCustomer = customerId
    if (customerId === 'new') {
      const created = await save.run(() => save.post<{ id: string }>('/api/customers', { ...fresh, email: '' }))
      if (!created) return
      nextCustomer = created.id
    }
    const result = await save.run(() => save.post<{ id: string }>('/api/jobs', {
      customerId: nextCustomer,
      date,
      start,
      end,
      techId: techId || null,
      catalogIds,
      ...(customItems.length ? { customItems: customItems.map(({ name, description, quantity }) => ({ name, description, quantity })) } : {}),
      customerNotes,
      officeNotes,
    }))
    if (result) navigate(`/office/jobs/${result.id}`)
  }

  return (
    <form className="stack" style={{ marginTop: 16 }} onSubmit={onSubmit} data-testid="dispatcher-new-job">
      <h1>New job</h1>
      <label className="field">Customer
        <select value={customerId} onChange={(event) => setCustomerId(event.target.value)} required data-testid="new-job-customer">
          <option value="">Choose</option>
          <option value="new">New customer</option>
          {[...data.customers].sort((a, b) => a.name.localeCompare(b.name)).map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
        </select>
      </label>
      {customerId === 'new' && (
        <div className="card stack">
          <input placeholder="Name" value={fresh.name} onChange={(event) => setFresh({ ...fresh, name: event.target.value })} required data-testid="new-customer-name" />
          <input placeholder="Phone" value={fresh.phone} onChange={(event) => setFresh({ ...fresh, phone: event.target.value })} />
          <input placeholder="Street" value={fresh.line1} onChange={(event) => setFresh({ ...fresh, line1: event.target.value })} />
          <div className="btn-row">
            <input placeholder="City" value={fresh.city} onChange={(event) => setFresh({ ...fresh, city: event.target.value })} />
            <input placeholder="ZIP" value={fresh.zip} onChange={(event) => setFresh({ ...fresh, zip: event.target.value })} />
          </div>
        </div>
      )}
      <div className="btn-row">
        <label className="field">Date<input type="date" value={date} onChange={(event) => setDate(event.target.value)} required /></label>
        <label className="field">Start<input type="time" value={start} onChange={(event) => setStart(event.target.value)} required /></label>
        <label className="field">End<input type="time" value={end} onChange={(event) => setEnd(event.target.value)} required /></label>
      </div>
      <div className="chips">
        {[['08:00', '10:00'], ['10:00', '12:00'], ['13:00', '15:00'], ['15:00', '17:00']].map(([from, to]) => (
          <button key={from} className="chip" type="button" onClick={() => { setStart(from); setEnd(to) }}>{formatTime(from)}</button>
        ))}
      </div>
      <TechPickField jobId="" techId={techId} onPick={setTechId} testId="dispatcher-new-tech" />
      <div className="card stack" data-testid="dispatcher-new-services">
        <h2>Services</h2>
        {catalogIds.map((id) => (
          <div className="between" key={id}>
            <span>{data.catalog.find((item) => item.id === id)?.name ?? 'Service'}</span>
            <button className="btn ghost" type="button" onClick={() => setCatalogIds(catalogIds.filter((item) => item !== id))}>Remove</button>
          </div>
        ))}
        {customItems.map((item, index) => (
          <div className="between" key={index}>
            <span>{item.name}{item.quantity !== 1 ? ' × ' + item.quantity : ''}{item.description ? <span className="small muted keep-lines" style={{ display: 'block' }}>{item.description}</span> : null}</span>
            <button className="btn ghost" type="button" onClick={() => setCustomItems(customItems.filter((_, i) => i !== index))}>Remove</button>
          </div>
        ))}
        <select
          value=""
          data-testid="dispatcher-add-service"
          onChange={(event) => {
            if (event.target.value) setCatalogIds([...catalogIds, event.target.value])
          }}
        >
          <option value="">Add a service</option>
          {data.catalog.filter((item) => item.active !== false).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <CustomItemPicker hidePrice saveHint="Custom item added. Save the job at the bottom to create it with this item." onPendingChange={setCustomPending} onAdd={(item) => { setCustomItems((current) => [...current, item]); setError('') }} />
      </div>
      <label className="field">Visit note<GrowTextarea value={customerNotes} onChange={(event) => setCustomerNotes(event.target.value)} /></label>
      <label className="field">Office note<GrowTextarea value={officeNotes} onChange={(event) => setOfficeNotes(event.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <ActionError message={save.error} />
      <button className="btn" type="submit" disabled={save.pending} data-testid="dispatcher-save-new-job">{save.pending ? 'Saving…' : 'Save job'}</button>
    </form>
  )
}

function OfficeJobForm() {
  usePage('Job')
  const { id } = useParams()
  const [params] = useSearchParams()
  const { data } = useData()
  const save = useSave()
  const navigate = useNavigate()
  const job = data.jobs.find((item) => item.id === id)
  const [customPending, setCustomPending] = useState(false)
  const [customError, setCustomError] = useState('')
  const [customSaved, setCustomSaved] = useState('')
  const [customerId, setCustomerId] = useState(job?.customerId ?? '')
  const [date, setDate] = useState(job?.date ?? params.get('date') ?? data.today)
  const [start, setStart] = useState(job?.start ?? '09:00')
  const [end, setEnd] = useState(job?.end ?? '11:00')
  const [techId, setTechId] = useState(job?.techId ?? '')
  const [techTouched, setTechTouched] = useState(Boolean(job))
  const [source, setSource] = useState<JobSource>(job?.source ?? 'direct')
  const [status, setStatus] = useState<JobStatus>(job?.status ?? 'scheduled')
  const [customerNotes, setCustomerNotes] = useState(job?.customerNotes ?? '')
  const [officeNotes, setOfficeNotes] = useState(job?.officeNotes ?? '')
  const [lines, setLines] = useState<LineDraft[]>(job?.lines.map((line) => ({ id: line.id, catalogId: line.catalogId, name: line.name, description: line.description ?? '', price: line.price, quantity: line.quantity || 1, partsMaterials: line.partsMaterials })) ?? [])
  const [fresh, setFresh] = useState({ name: '', phone: '(404) 555-0100', line1: '', city: 'Atlanta', zip: '30303', area: 'Midtown' })

  useEffect(() => {
    if (!job) return
    setCustomerId(job.customerId)
    setDate(job.date)
    setStart(job.start)
    setEnd(job.end)
    setTechId(job.techId ?? '')
    setTechTouched(true)
    setSource(job.source)
    setStatus(job.status)
    setCustomerNotes(job.customerNotes)
    setOfficeNotes(job.officeNotes)
    setLines(job.lines.map((line) => ({ id: line.id, catalogId: line.catalogId, name: line.name, description: line.description ?? '', price: line.price, quantity: line.quantity || 1, partsMaterials: line.partsMaterials })))
  }, [job?.id])

  const selectedCustomer = data.customers.find((customer) => customer.id === customerId)
  const zip = customerId === 'new' ? fresh.zip : selectedCustomer?.zip ?? ''
  const suggestedTechId = techIdForZip(data.techs, zip)
  const suggestedName = data.techs.find((tech) => tech.id === suggestedTechId)?.name
  useEffect(() => {
    if (job || techTouched) return
    setTechId(suggestedTechId ?? '')
  }, [job, techTouched, suggestedTechId])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setCustomError('')
    if (customPending && !(job && jobIsSigned(data, job))) {
      setCustomError(CUSTOM_PENDING_MESSAGE)
      return
    }
    let nextCustomer = customerId
    if (customerId === 'new') {
      const area = AREAS.find((item) => item.name === fresh.area) ?? AREAS[0]
      const created = await save.run(() => save.post<{ id: string }>('/api/customers', { ...fresh, neighborhood: fresh.area, lat: area.lat, lng: area.lng, email: '' }))
      if (!created) return
      nextCustomer = created.id
    }
    const signed = Boolean(job && jobIsSigned(data, job))
    const payload = { customerId: nextCustomer, date, start, end, techId: techId || null, source, status, customerNotes, officeNotes, ...(signed ? {} : { lines }) }
    const result = await save.run(() => job ? save.patch<{ id: string }>(`/api/jobs/${job.id}`, payload) : save.post<{ id: string }>('/api/jobs', payload))
    if (result) navigate(`/office/jobs/${result.id}`)
  }


  return (
    <form className="stack" style={{ marginTop: 16 }} onSubmit={onSubmit}>
      <div className="between">
        <h1>{job ? 'Edit job' : 'New job'}</h1>
        {job && <Link to={`/jobs/${job.id}`}>Open tech view</Link>}
      </div>
      {job && settledOutsideApp(job, data) && <p className="chip" data-testid="settled-outside-app">{SETTLED_OUTSIDE_APP}</p>}
      {job && <SignedNotice job={job} />}
      <label className="field">Customer
        <select value={customerId} onChange={(event) => setCustomerId(event.target.value)} required>
          <option value="">Choose</option>
          <option value="new">New sample customer</option>
          {data.customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
        </select>
      </label>
      {customerId === 'new' && (
        <div className="card stack">
          <input placeholder="Name" value={fresh.name} onChange={(event) => setFresh({ ...fresh, name: event.target.value })} required />
          <input placeholder="Phone" value={fresh.phone} onChange={(event) => setFresh({ ...fresh, phone: event.target.value })} />
          <input placeholder="Street" value={fresh.line1} onChange={(event) => setFresh({ ...fresh, line1: event.target.value })} />
          <div className="btn-row">
            <input placeholder="City" value={fresh.city} onChange={(event) => setFresh({ ...fresh, city: event.target.value })} />
            <input placeholder="ZIP" value={fresh.zip} onChange={(event) => setFresh({ ...fresh, zip: event.target.value })} />
          </div>
          <select value={fresh.area} onChange={(event) => setFresh({ ...fresh, area: event.target.value })}>
            {AREAS.map((area) => <option key={area.name}>{area.name}</option>)}
          </select>
        </div>
      )}
      <div className="btn-row">
        <label className="field">Date<input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
        <label className="field">Start<input type="time" value={start} onChange={(event) => setStart(event.target.value)} /></label>
        <label className="field">End<input type="time" value={end} onChange={(event) => setEnd(event.target.value)} /></label>
      </div>
      <TechPickField jobId={job?.id ?? ''} techId={techId} onPick={(next) => { setTechTouched(true); setTechId(next) }} testId="office-tech" />
      {!job && suggestedName && <p className="small muted">Suggested from ZIP {zip}: {suggestedName}. The office can pick someone else.</p>}
      <div className="chips">
        {[
          ['08:00', '10:00'],
          ['10:00', '12:00'],
          ['13:00', '15:00'],
          ['15:00', '17:00'],
        ].map(([from, to]) => (
          <button key={from} className="chip" type="button" onClick={() => { setStart(from); setEnd(to) }}>{formatTime(from)}</button>
        ))}
      </div>
      <label className="field">Source
        <select value={source} onChange={(event) => setSource(event.target.value as JobSource)}>
          <option value="direct">Express Air</option>
          <option value="mister_brush">Mister Brush · no customer texts</option>
        </select>
      </label>
      <label className="field">Status
        <select value={status} onChange={(event) => setStatus(event.target.value as JobStatus)}>
          <option value="scheduled">Scheduled</option>
          <option value="on_my_way">On my way</option>
          <option value="started">In progress</option>
          <option value="completed">Completed</option>
        </select>
      </label>
      <div className="card stack" data-testid="office-planned-items">
        <h2>Services</h2>
        <p className="small muted">Planned items stay visible here for the office before the technician starts the job.</p>
        {job && jobIsSigned(data, job) && <p className="small">This estimate is signed. Change the price or quantity on the items page so the customer can sign a change order.</p>}
        {job && jobIsSigned(data, job) && <Link className="btn" to={`/jobs/${job.id}/items`} data-testid="office-edit-price">Edit price</Link>}
        {lines.map((line, index) => (
          <div className="stack" key={`${line.name}-${index}`}>
            <div className="between">
              <span>{line.name}{(() => { const item = data.catalog.find((entry) => entry.id === line.catalogId); return !line.catalogId || (item && item.price !== line.price) ? ' · changed from standard' : '' })()}</span>
              <QuantityField value={line.quantity} testId={`office-qty-${index}`} onDraft={() => undefined} onCommit={(quantity) => setLines(lines.map((item, i) => i === index ? { ...item, quantity } : item))} />
              <DecimalInput value={line.price} disabled={Boolean(job && jobIsSigned(data, job))} onCommit={(price) => setLines(lines.map((item, i) => i === index ? { ...item, price: commitLinePrice(String(price), line.price) } : item))} />
              <label className="row">
                <input type="checkbox" checked={line.partsMaterials} onChange={(event) => setLines(lines.map((item, i) => i === index ? { ...item, partsMaterials: event.target.checked } : item))} />
                <span>Parts / materials</span>
              </label>
              <button className="btn ghost" type="button" disabled={Boolean(job && jobIsSigned(data, job))} onClick={() => setLines(lines.filter((_, i) => i !== index))}>Remove</button>
            </div>
            <label className="field">Description
              <GrowTextarea data-testid={`office-line-description-${index}`} value={line.description} disabled={Boolean(job && jobIsSigned(data, job))} onChange={(event) => setLines(lines.map((item, i) => i === index ? { ...item, description: event.target.value } : item))} />
            </label>
          </div>
        ))}
        <select
          value=""
          onChange={(event) => {
            const item = data.catalog.find((entry) => entry.id === event.target.value)
            if (!item) return
            setLines([...lines, { catalogId: item.id, name: item.name, description: item.description, price: item.price, quantity: 1, partsMaterials: isMaterialsCategory(item.category) }])
          }}
        >
          <option value="">Add from catalog</option>
          {data.catalog.filter((item) => item.active !== false).map((item) => <option key={item.id} value={item.id}>{item.name} · {money(item.price)}</option>)}
        </select>
        {job && jobIsSigned(data, job)
          ? <Link className="btn add-custom-item" to={'/jobs/' + job.id + '/items?custom=1'} data-testid="add-custom-item">+ Custom item</Link>
          : <CustomItemPicker
              onPendingChange={setCustomPending}
              saveHint={job ? undefined : 'Custom item added. Tap Save job at the bottom to create the job with this item.'}
              onAdd={(item) => {
                const next = [...lines, { ...item, partsMaterials: false }]
                setLines(next)
                setCustomError('')
                setCustomSaved('')
                if (job) {
                  void save.run(() => save.patch<Job>('/api/jobs/' + job.id, { lines: next })).then((saved) => {
                    if (saved) {
                      setLines((current) => current.map((line, index) => ({ ...line, id: line.id ?? saved.lines[index]?.id })))
                      setCustomSaved('Custom item saved to the job.')
                    } else {
                      setCustomError('The custom item was not saved. Tap Save job to try again.')
                    }
                  })
                }
              }}
            />}
          {customSaved && <p className="small" role="status">{customSaved}</p>}
      </div>
      <label className="field">Visit note<GrowTextarea data-testid="office-visit-note" value={customerNotes} onChange={(event) => setCustomerNotes(event.target.value)} /></label>
      <label className="field">Office note<GrowTextarea data-testid="office-office-note" value={officeNotes} onChange={(event) => setOfficeNotes(event.target.value)} /></label>
      {customError && <p className="error" role="alert">{customError}</p>}
      <ActionError message={save.error} />
      <button className="btn" type="submit" disabled={save.pending || lines.length === 0}>Save job</button>
      {job && data.sampleData === true && (
        <button className="btn danger" type="button" disabled={save.pending} onClick={async () => {
          const result = await save.run(() => fetch(`/api/jobs/${job.id}`, { method: 'DELETE' }).then(async (res) => {
            const body = await res.json()
            if (!res.ok) throw new Error(body.error || 'Could not remove')
            return body
          }))
          if (result) navigate('/office/dispatch')
        }}>
          Remove sample job
        </button>
      )}
      {job && <CustomerStatusControl job={job} />}
      <ActivityFeed jobId={job?.id} />
    </form>
  )
}

function TechPickField({ jobId, techId, onPick, testId }: { jobId: string; techId: string; onPick: (techId: string) => void; testId: string }) {
  const { data } = useData()
  const [drives, setDrives] = useState<{ techId: string; hint: string }[]>([])
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState({ left: 0, width: 0, top: 0, bottom: 0, maxHeight: 240, flip: false })
  const buttonRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const choices = data.techs.filter((tech) => tech.active || tech.id === techId)
  useEffect(() => {
    if (!jobId) {
      setDrives([])
      return
    }
    let cancelled = false
    void api<{ techs: { techId: string; hint: string }[] }>(`/api/office/assign-hints?jobId=${encodeURIComponent(jobId)}`)
      .then((body) => { if (!cancelled) setDrives(body.techs) })
      .catch(() => { if (!cancelled) setDrives([]) })
    return () => { cancelled = true }
  }, [jobId])

  useLayoutEffect(() => {
    if (!open) return
    function place() {
      const button = buttonRef.current
      if (!button) return
      const rect = button.getBoundingClientRect()
      const nav = document.querySelector('.office-bottom')
      const navBox = nav?.getBoundingClientRect()
      const navVisible = Boolean(nav && navBox && getComputedStyle(nav).display !== 'none' && navBox.height > 0)
      const floor = navVisible && navBox ? navBox.top : window.innerHeight
      const gap = 8
      const spaceBelow = floor - rect.bottom - gap
      const spaceAbove = rect.top - gap
      const flip = spaceBelow < 220 && spaceAbove > spaceBelow
      const room = Math.max(120, flip ? spaceAbove : spaceBelow)
      setMenu({
        left: Math.max(8, rect.left),
        width: Math.min(rect.width, window.innerWidth - 16),
        top: rect.bottom + 4,
        bottom: window.innerHeight - rect.top + 4,
        maxHeight: Math.min(room, window.innerHeight - 16),
        flip,
      })
    }
    place()
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    function onPointer(event: MouseEvent) {
      const target = event.target as Node
      if (buttonRef.current?.contains(target) || listRef.current?.contains(target)) return
      setOpen(false)
    }
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onPointer)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onPointer)
    }
  }, [open, choices.length])

  const selected = choices.find((tech) => tech.id === techId)
  const selectedHint = drives.find((entry) => entry.techId === techId)?.hint
  function choose(next: string) {
    onPick(next)
    setOpen(false)
  }

  return (
    <div className="field">
      <span>Technician</span>
      <button
        ref={buttonRef}
        className="tech-pick"
        type="button"
        data-testid={testId}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {selected?.name ?? 'Unassigned'}
      </button>
      {selectedHint && <span className="small muted">{selectedHint} from home</span>}
      {open && createPortal(
        <div
          ref={listRef}
          className="tech-pick-menu"
          role="listbox"
          aria-label="Technician"
          data-testid={`${testId}-list`}
          style={{
            left: menu.left,
            width: menu.width,
            maxHeight: menu.maxHeight,
            top: menu.flip ? undefined : menu.top,
            bottom: menu.flip ? menu.bottom : undefined,
          }}
        >
          <button className="tech-pick-option" type="button" role="option" aria-selected={!techId} data-testid={`${testId}-option-none`} onClick={() => choose('')}>Unassigned</button>
          {choices.map((tech) => {
            const drive = drives.find((entry) => entry.techId === tech.id)
            return (
              <button
                key={tech.id}
                className="tech-pick-option"
                type="button"
                role="option"
                aria-selected={tech.id === techId}
                data-testid={`${testId}-option-${tech.id}`}
                onClick={() => choose(tech.id)}
              >
                <span className="dot" style={{ background: tech.color }} />
                <span>{tech.name}{drive?.hint ? ` · ${drive.hint} from home` : ''}</span>
              </button>
            )
          })}
        </div>,
        document.body,
      )}
    </div>
  )
}

function TeamTechCard({
  tech,
  todayCount,
  balance,
  role,
  onDirtyChange,
}: {
  tech: Tech
  todayCount: number
  balance: number
  role: string | undefined
  onDirtyChange: (techId: string, dirty: boolean) => void
}) {
  const { reload } = useData()
  const serverPercent = String(Math.round(tech.commissionRate * 100))
  const serverHome = tech.homeAddress ?? ''
  const [name, setName] = useState(tech.name)
  const [commissionText, setCommissionText] = useState(serverPercent)
  const [homeAddress, setHomeAddress] = useState(serverHome)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const nameDirty = role !== 'dispatcher' && name.trim() !== tech.name
  const parsedPercent = Number(commissionText.trim())
  const commissionDirty = commissionText.trim() !== serverPercent
  const homeDirty = role === 'owner' && homeAddress.trim() !== serverHome
  const dirty = nameDirty || commissionDirty || homeDirty

  useEffect(() => {
    onDirtyChange(tech.id, dirty)
    return () => onDirtyChange(tech.id, false)
  }, [tech.id, dirty, onDirtyChange])

  useEffect(() => {
    if (!dirty) {
      setName(tech.name)
      setCommissionText(serverPercent)
      setHomeAddress(serverHome)
    }
  }, [tech.name, serverPercent, serverHome, dirty])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!dirty || saving) return
    setError(null)
    setSaved(false)
    if (nameDirty && !name.trim()) {
      setError('Enter a display name.')
      return
    }
    if (commissionDirty && (commissionText.trim() === '' || !Number.isFinite(parsedPercent) || parsedPercent < 0 || parsedPercent > 100)) {
      setError('Commission needs to be between 0% and 100%.')
      return
    }
    setSaving(true)
    try {
      if (nameDirty || commissionDirty) {
        const body: Record<string, unknown> = {}
        if (nameDirty) body.name = name.trim()
        if (commissionDirty) body.commissionPercent = parsedPercent
        await patch(`/api/techs/${tech.id}`, body)
      }
      if (homeDirty) {
        await patch(`/api/techs/${tech.id}/home`, { homeAddress: homeAddress.trim() })
      }
      await reload({ force: true })
      setSaved(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save changes.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="card stack" onSubmit={(event) => void submit(event)} data-testid={`team-card-${tech.id}`}>
      <div className="between">
        <h2>{tech.name}</h2>
        <span className="chip" data-testid={`tech-rate-${tech.id}`}>{Math.round(tech.commissionRate * 100)}%</span>
      </div>
      <p className="muted">{todayCount} jobs today · balance {money(balance)}</p>
      {role !== 'dispatcher' && (
        <label className="field">Display name
          <input
            data-testid={`tech-name-${tech.id}`}
            value={name}
            onChange={(event) => { setName(event.target.value); setSaved(false) }}
          />
        </label>
      )}
      <label className="field">Commission percent
        <input
          data-testid={`tech-commission-${tech.id}`}
          inputMode="decimal"
          value={commissionText}
          onChange={(event) => { setCommissionText(event.target.value); setSaved(false) }}
        />
      </label>
      {role === 'owner' && (
        <label className="field">Home address
          <input
            data-testid={`home-${tech.id}`}
            value={homeAddress}
            placeholder="Home address"
            onChange={(event) => { setHomeAddress(event.target.value); setSaved(false) }}
          />
        </label>
      )}
      {role === 'owner' && tech.homeAddress && <p className="small muted">Saved home is private to the owner, dispatcher, and this technician.</p>}
      <ActionError message={error} />
      <div className="between">
        <button className="btn inline" type="submit" disabled={!dirty || saving} data-testid={`save-tech-${tech.id}`}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        {saved && !dirty && <span className="chip" data-testid={`saved-tech-${tech.id}`}>Saved</span>}
        {dirty && <span className="small muted">Unsaved changes</span>}
      </div>
      <Link to={`/office/techs/${tech.id}`}>Open balance</Link>
    </form>
  )
}

export function TeamPage() {
  usePage('Team')
  const { data } = useData()
  const { session } = useSession()
  const [dirtyMap, setDirtyMap] = useState<Record<string, boolean>>({})
  const hasUnsaved = Object.values(dirtyMap).some(Boolean)

  const onDirtyChange = useCallback((techId: string, dirty: boolean) => {
    setDirtyMap((current) => {
      if (Boolean(current[techId]) === dirty) return current
      return { ...current, [techId]: dirty }
    })
  }, [])

  useEffect(() => {
    if (!hasUnsaved) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [hasUnsaved])

  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>Team</h1>
      <p className="muted">Pay methods are set on Admin, separately for each technician. Mister Brush’s half comes off first.</p>
      {hasUnsaved && <p className="small" role="status">You have unsaved changes. Press Save on each card before leaving.</p>}
      {data.techs.map((tech) => {
        const statement = techStatement(data, tech.id)
        const todayCount = data.jobs.filter((job) => job.date === data.today && job.techId === tech.id).length
        return (
          <TeamTechCard
            key={tech.id}
            tech={tech}
            todayCount={todayCount}
            balance={statement?.balance ?? 0}
            role={session?.role}
            onDirtyChange={onDirtyChange}
          />
        )
      })}
    </div>
  )
}

export function OfficeMoney() {
  usePage('Money')
  const { data } = useData()
  const { session } = useSession()
  const save = useSave()
  const pending = data.payments.filter((payment) => payment.status === 'pending')
  const openJobs = data.jobs.filter((job) => {
    const summary = jobMoney(data, job)
    return job.status === 'completed' && summary.balance > 0 && summary.state !== 'pending' && summary.state !== 'unknown'
  })
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>Money</h1>
      <p className="muted">{PAYMENT_POLICY}</p>
      <Link className="btn secondary" to="/office/unmatched">Unmatched payments</Link>
      {(data.unmatchedZelle ?? []).length > 0 && (
        <Link className="btn secondary" to="/office/unmatched" data-testid="money-unmatched-zelle">Unmatched Zelle ({(data.unmatchedZelle ?? []).length})</Link>
      )}
      <h2>Zelle waiting on the bank</h2>
      <p className="muted">Only the office confirms a Zelle deposit. The invoice is created after that confirmation.</p>
      {pending.length === 0 && <p className="muted">No Zelle payments are waiting.</p>}
      {pending.map((payment) => {
        const job = data.jobs.find((item) => item.id === payment.jobId)
        const customer = data.customers.find((item) => item.id === job?.customerId)
        const signed = job ? jobIsSigned(data, job) : false
        return (
          <article key={payment.id} className="card stack" data-testid={`zelle-card-${payment.id}`}>
            <div className="between"><strong>{customer?.name}</strong><span className="money">{money(payment.amount + payment.tip)}</span></div>
            <p className="muted">{payment.reference}</p>
            {!signed && <span className="chip badge" data-testid="estimate-not-signed">Estimate not signed yet</span>}
            <div className="btn-row">
              {(session?.role === 'owner' || session?.role === 'office') && (
                <button
                  className="btn"
                  type="button"
                  data-testid="confirm-zelle"
                  disabled={save.pending || !signed}
                  onClick={() => save.run(() => save.post(`/api/payments/${payment.id}/resolve`, { action: 'confirm' }), payment.id)}
                >
                  Confirm Zelle received
                </button>
              )}
              <button className="btn secondary" type="button" disabled={save.pending} onClick={() => save.run(() => save.post(`/api/payments/${payment.id}/resolve`, { action: 'clear' }), payment.id)}>Not received</button>
            </div>
            {!signed && <p className="error" data-testid="zelle-sign-first">The customer needs to sign the estimate first.</p>}
            <ActionError message={save.errorFor(payment.id)} />
          </article>
        )
      })}
      <h2>Completed and unpaid</h2>
      {openJobs.map((job) => <JobLine key={job.id} job={job} note={money(jobMoney(data, job).balance)} />)}
      <h2>Tech balances</h2>
      {data.techs.map((tech) => (
        <Link key={tech.id} className="card" to={`/office/techs/${tech.id}`}>
          <div className="between"><strong>{tech.name}</strong><span className="money">{money(techStatement(data, tech.id)?.net ?? 0)}</span></div>
        </Link>
      ))}
      <Link className="btn secondary" to="/office/settlement">{payoutWeekdayLabel(data.settings.payoutWeekday)} payout</Link>
    </div>
  )
}

type MbSyncRow = { eventId: string; type: string; jobNumber: string; occurredAt: string; status: string; attempts: number; lastError: string; sentAt: string | null }

/** Owner-only list of updates sent to the Mister Brush sync routine. */
function MbSyncLog() {
  const [log, setLog] = useState<{ enabled: boolean; events: MbSyncRow[]; waitingPhotoBatches: { jobId: string; photos: number }[] } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    api<{ enabled: boolean; events: MbSyncRow[]; waitingPhotoBatches: { jobId: string; photos: number }[] }>('/api/owner/mb-sync')
      .then((body) => { if (live) setLog(body) })
      .catch((err: unknown) => { if (live) setError(err instanceof Error ? err.message : 'Could not load the Mister Brush sync log.') })
    return () => { live = false }
  }, [])
  const label = (status: string) => (status === 'sent' ? 'Sent' : status === 'failed' ? 'Failed' : 'Waiting')
  return (
    <section className="card stack" data-testid="mb-sync-log">
      <h2>Mister Brush sync</h2>
      <p className="muted">Updates on Mister Brush jobs sent to the Mister Brush sync routine. Only you can see this list.</p>
      {error && <p className="small">{error}</p>}
      {log && !log.enabled && <p className="muted">The Mister Brush sync is not connected yet.</p>}
      {log && log.waitingPhotoBatches.length > 0 && <p className="muted">{log.waitingPhotoBatches.length} photo update{log.waitingPhotoBatches.length === 1 ? '' : 's'} waiting to be grouped.</p>}
      {log && log.enabled && log.events.length === 0 && <p className="muted">No Mister Brush updates yet.</p>}
      {log && log.events.slice(0, 30).map((row) => (
        <div key={row.eventId} className="between" data-testid="mb-sync-row">
          <span>{row.jobNumber} · {row.type.replaceAll('_', ' ')}</span>
          <span className="muted">{label(row.status)}{row.status === 'failed' && row.lastError ? ' (' + row.lastError + ')' : ''} · {new Date(row.occurredAt).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
        </div>
      ))}
    </section>
  )
}

function UnmatchedZelleSection() {
  const { data, reload } = useData()
  const save = useSave()
  const rows = data.unmatchedZelle ?? []
  const openJobs = data.jobs.filter((job) => job.status !== 'cancelled' && jobMoney(data, job).balance > 0)
  const [jobByRow, setJobByRow] = useState<Record<string, string>>({})
  return (
    <section className="stack" data-testid="unmatched-zelle">
      <h1>Unmatched Zelle</h1>
      <p className="muted">Chase Zelle alerts land here when the app could not match exactly one open job by the job number in the memo, or by the sender name and amount. Pick the job and apply it, or dismiss it if it is not a customer payment.</p>
      {rows.length === 0 && <p className="muted">No unmatched Zelle payments.</p>}
      {rows.map((row) => (
        <article key={row.id} className="card stack" data-testid="unmatched-zelle-row">
          <div className="between"><strong>{money(row.amount)}</strong><span className="muted">#{row.transactionNumber}</span></div>
          <p>From {row.senderName || 'Unknown sender'}{row.sentDate ? ` · sent ${row.sentDate}` : ''}</p>
          <p className="muted">Memo: {row.memo || 'N/A'}</p>
          <p className="muted">{row.reason}</p>
          <label className="field">Apply to job
            <select value={jobByRow[row.id] ?? ''} onChange={(event) => setJobByRow({ ...jobByRow, [row.id]: event.target.value })}>
              <option value="">Pick a job</option>
              {openJobs.map((job) => {
                const customer = data.customers.find((item) => item.id === job.customerId)
                return <option key={job.id} value={job.id}>{jobPayCode(job)} · {customer?.name ?? job.id} · {money(jobMoney(data, job).balance)}</option>
              })}
            </select>
          </label>
          <div className="btn-row">
            <button className="btn" type="button" disabled={save.pending || !jobByRow[row.id]} onClick={() => save.run(async () => {
              await save.post(`/api/unmatched-zelle/${row.id}/apply`, { jobId: jobByRow[row.id] })
              await reload()
            }, row.id)}>Apply to job</button>
            <button className="btn secondary" type="button" disabled={save.pending} onClick={() => save.run(async () => {
              await save.post(`/api/unmatched-zelle/${row.id}/dismiss`, {})
              await reload()
            }, `dismiss-${row.id}`)}>Dismiss</button>
          </div>
          <ActionError message={save.errorFor(row.id)} />
        </article>
      ))}
    </section>
  )
}

export function UnmatchedPage() {
  usePage('Unmatched payments')
  const { data, reload } = useData()
  const save = useSave()
  const unmatched = data.unmatchedPayments ?? []
  const openJobs = data.jobs.filter((job) => jobMoney(data, job).balance > 0)
  const [jobByPayment, setJobByPayment] = useState<Record<string, string>>({})
  const [fallbackJob, setFallbackJob] = useState(openJobs[0]?.id ?? '')
  const [stripePaymentId, setStripePaymentId] = useState('')
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <UnmatchedZelleSection />
      <h1>Match payment</h1>
      <p className="muted">Tap to Pay from the Stripe app lands here when the job code is missing and the amount does not match exactly one open job within 30 minutes.</p>
      <h2>Surcharge refunds</h2>
      {(data.surchargeRefunds ?? []).length === 0 && <p className="muted">No surcharge refunds.</p>}
      {(data.surchargeRefunds ?? []).map((row) => (
        <article key={row.id} className="card stack" data-testid="surcharge-refund-row">
          <div className="between"><strong>{money(row.amount)}</strong><span className="muted">{row.status}</span></div>
          <p>{row.reason}</p>
          <p className="muted">{row.jobId} · {row.stripePaymentId}</p>
        </article>
      ))}
      {unmatched.length === 0 && <p className="muted">No unmatched payments.</p>}
      {unmatched.map((row) => (
        <article key={row.id} className="card stack" data-testid="unmatched-row">
          <div className="between"><strong>{money(row.amount)}</strong><span className="muted">{row.stripePaymentId}</span></div>
          <p>{row.description || 'No description'}</p>
          <p className="muted">{row.reason}</p>
          {row.reference && <p className="muted">Reference {row.reference}</p>}
          <label className="field">Attach to job
            <select value={jobByPayment[row.id] ?? ''} onChange={(event) => setJobByPayment({ ...jobByPayment, [row.id]: event.target.value })}>
              <option value="">Pick a job</option>
              {openJobs.map((job) => {
                const customer = data.customers.find((item) => item.id === job.customerId)
                return <option key={job.id} value={job.id}>{customer?.name ?? job.id} · {money(jobMoney(data, job).balance)}</option>
              })}
            </select>
          </label>
          <button className="btn" type="button" disabled={save.pending || !jobByPayment[row.id]} onClick={() => save.run(async () => {
            await save.post(`/api/unmatched/${row.id}/attach`, { jobId: jobByPayment[row.id] })
            await reload()
          }, row.id)}>Attach to job</button>
          <ActionError message={save.errorFor(row.id)} />
        </article>
      ))}
      <section className="card stack">
        <h2>Mark a job paid by Tap to Pay</h2>
        <p className="muted">Use this when the webhook did not match and you have the Stripe payment id.</p>
        <label className="field">Job
          <select value={fallbackJob} onChange={(event) => setFallbackJob(event.target.value)}>
            {openJobs.map((job) => {
              const customer = data.customers.find((item) => item.id === job.customerId)
              return <option key={job.id} value={job.id}>{customer?.name ?? job.id} · {money(jobMoney(data, job).balance)}</option>
            })}
          </select>
        </label>
        <label className="field">Stripe payment id
          <input value={stripePaymentId} onChange={(event) => setStripePaymentId(event.target.value)} placeholder="pi_…" />
        </label>
        <button className="btn" type="button" disabled={save.pending || !fallbackJob || !stripePaymentId} onClick={() => save.run(async () => {
          await save.post(`/api/jobs/${fallbackJob}/payments/tap-office`, { stripePaymentId })
          setStripePaymentId('')
          await reload()
        }, 'tap-office')}>Mark paid</button>
        <ActionError message={save.errorFor('tap-office')} />
      </section>
    </div>
  )
}

export function TechBalance() {
  const { id = '' } = useParams()
  const tech = useData().data.techs.find((item) => item.id === id)
  usePage(tech?.name ?? 'Balance')
  return (
    <div style={{ marginTop: 16 }}>
      <h1>{tech?.name ?? 'Balance'}</h1>
      <Statement techId={id} allowPayout />
    </div>
  )
}

export function SettlementPage() {
  const { data } = useData()
  const { session } = useSession()
  const save = useSave()
  const weekday = data.settings.payoutWeekday ?? 'monday'
  const initial = settlementWeek(data.today, weekday)
  const [start, setStart] = useState(initial.start)
  const [handoff, setHandoff] = useState<Record<string, number>>({})
  const weekEnd = addDays(start, 6)
  const payoutDate = payoutDateForWeek(weekEnd, weekday)
  const report = settlementReport(data, start, weekEnd)
  const payoutLabel = payoutWeekdayLabel(weekday)
  const week = { start, end: weekEnd, payoutDate }
  const activeTechs = data.techs.filter((tech) => tech.active)
  const grandTotal = round2(activeTechs.reduce((sum, tech) => sum + (payoutBreakdown(data, tech.id, week)?.net ?? 0), 0))
  usePage(`${payoutLabel} payout`)
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>{payoutLabel} payout</h1>
      <p className="muted" data-testid="payout-date">Pay week Monday {formatDay(start, false)} – Sunday {formatDay(weekEnd, false)}. Paid out {payoutLabel}, {formatDay(payoutDate, false)}.</p>
      <p className="muted">This payout is each technician’s net for that week: commission + card, tap, and Zelle tips − cash held. Mister Brush is settled separately on Sunday.</p>
      <section className="card" data-testid="payout-grand">
        <div className="between">
          <strong>All technicians</strong>
          <strong className="money payout-net" data-testid="payout-grand-total">{money(grandTotal)}</strong>
        </div>
        <p className="small muted">Grand total of every technician’s net payout for this week.</p>
      </section>
      <details className="card" data-testid="how-calculated">
        <summary>How this is calculated</summary>
        <p className="small">Commission base is the job subtotal of services after discounts. Tips, card surcharge, sales tax, and refunds stay out of that base, and a refunded service amount reduces it. Each technician’s rate is set by the office. The current default is 30%. Commission is rounded to the cent once per job.</p>
        <p className="small">Net = commission + tips on card, tap, and Zelle − cash held. Cash tips stay with the technician, so they are shown and neither added nor subtracted. Positive means the business owes the technician. Negative means the technician owes the business.</p>
        <p className="small">Mister Brush jobs keep the existing office split, separate from tech commission. That commission math is unchanged.</p>
      </details>
      {activeTechs.map((tech) => {
        const statement = techStatement(data, tech.id, week)
        const breakdown = payoutBreakdown(data, tech.id, week)
        if (!statement || !breakdown) return null
        const amount = handoff[tech.id] ?? statement.cashHeld
        const rateLabel = breakdown.rates.length === 1
          ? `${Math.round(breakdown.rates[0] * 100)}%`
          : breakdown.rates.length > 1
            ? breakdown.rates.map((rate) => `${Math.round(rate * 100)}%`).join(', ')
            : `${Math.round(tech.commissionRate * 100)}%`
        return (
          <section key={tech.id} className="card stack" data-testid={`settlement-${tech.id}`}>
            <div className="between"><strong>{tech.name}</strong><span className="money">{money(statement.net)}</span></div>
            <div className="between"><span>Jobs</span><span data-testid={`jobs-${tech.id}`}>{breakdown.jobs}</span></div>
            <div className="between"><span>Services total</span><span className="money" data-testid={`collected-${tech.id}`}>{money(breakdown.collected)}</span></div>
            <p className="small muted">Service amount collected, excluding tips, card surcharge, and sales tax.</p>
            <div className="between"><span>Commission {rateLabel}</span><span className="money" data-testid={`commission-${tech.id}`}>{money(breakdown.commission)}</span></div>
            <div className="between"><span>Refunds adjustment</span><span className="money" data-testid={`refunds-${tech.id}`}>{money(breakdown.refunds)}</span></div>
            <p className="small muted">Refunded services already reduced the commission. They are not subtracted again.</p>
            <div className="between"><span>Tips</span><span className="money" data-testid={`card-tips-${tech.id}`}>{money(breakdown.cardTips)}</span></div>
            <div className="between"><span>Cash tips (shown, not added)</span><span className="money" data-testid={`cash-tips-${tech.id}`}>{money(breakdown.cashTips)}</span></div>
            <div className="between"><span>Cash held by tech</span><span className="money" data-testid={`cash-held-${tech.id}`}>{money(breakdown.cashHeld)}</span></div>
            {(breakdown.partner > 0 || breakdown.materials > 0) && (
              <>
                {breakdown.partner > 0 && <div className="between"><span>Mister Brush partner share</span><span className="money" data-testid={`partner-${tech.id}`}>{money(breakdown.partner)}</span></div>}
                {breakdown.materials > 0 && <div className="between"><span>Materials deduction</span><span className="money" data-testid={`materials-${tech.id}`}>{money(breakdown.materials)}</span></div>}
              </>
            )}
            <div className="between payout-net-row">
              <strong>Net payout</strong>
              <strong className="money payout-net" data-testid={`net-${tech.id}`}>{money(breakdown.net)}</strong>
            </div>
            <p className="small muted">{statement.net >= 0 ? 'The business owes this technician.' : 'This technician owes the business.'}</p>
            <p className="small" data-testid={`payout-status-${tech.id}`}>Status: {(data.payoutWeeks ?? []).find((row) => row.techId === tech.id && row.weekStart === start)?.status ?? 'pending'}</p>
            <p className="small muted">Pay date {formatDay(payoutDate, false)}. Net = commission + tips − cash held by tech.</p>
            {session?.role === 'owner' || session?.role === 'office' ? (
              <div className="chips">
                <button className="btn secondary inline" type="button" data-testid={`approve-${tech.id}`} disabled={save.pending} onClick={() => void save.run(() => save.post('/api/payout-weeks', { techId: tech.id, weekStart: start, status: 'approved' }))}>Approve</button>
                <button className="btn inline" type="button" data-testid={`mark-paid-${tech.id}`} disabled={save.pending} onClick={() => void save.run(() => save.post('/api/payout-weeks', { techId: tech.id, weekStart: start, status: 'paid' }))}>Mark paid</button>
              </div>
            ) : null}
            {statement.lines.map((line) => {
              const customer = data.customers.find((item) => item.id === line.customerId)
              return (
                <article key={line.paymentId} className="stack">
                  <div className="between"><span>{line.jobCode} · {customer?.name}</span><span className="money">{money(line.commission)}</span></div>
                  <p className="small muted">{formatDay(line.date, false)} · services {money(line.amount)} · {Math.round(line.rate * 100)}% · tip {money(line.tip)} · {line.method === 'cash' ? 'cash' : line.method}</p>
                  <p className="small muted">{line.calculation}</p>
                </article>
              )
            })}
            {data.jobs.filter((job) => job.techId === tech.id && job.paymentUnknown && job.date >= start && job.date <= weekEnd).map((job) => (
              <p key={job.id} className="small" data-testid={`unknown-${job.id}`}>{jobPayCode(job)} payment unknown. Not counted in this payout.</p>
            ))}
            {data.jobs.filter((job) => job.techId === tech.id && settledOutsideApp(job, data) && job.date >= start && job.date <= weekEnd).map((job) => (
              <p key={`settled-${job.id}`} className="small" data-testid={`settled-${job.id}`}>{jobPayCode(job)} {SETTLED_OUTSIDE_APP}. Not counted in this payout.</p>
            ))}
            {session?.role === 'owner' && statement.cashHeld > 0 && (
              <form
                className="stack"
                onSubmit={(event) => {
                  event.preventDefault()
                  void save.run(() => save.post('/api/cash-handoffs', { techId: tech.id, amount, weekStart: start }))
                }}
              >
                <label className="field">Cash handed in before the {payoutLabel} payout
                  <DecimalInput value={amount} onCommit={(next) => setHandoff((current) => ({ ...current, [tech.id]: next }))} testId={`handoff-${tech.id}`} />
                </label>
                <button className="btn" type="submit" data-testid={`record-handoff-${tech.id}`} disabled={save.pending}>Record cash handed in</button>
              </form>
            )}
          </section>
        )
      })}
      <div className="chips">
        <button className="btn secondary inline" type="button" data-testid="payout-csv" onClick={() => {
          void fetch(`/api/payouts.csv?start=${encodeURIComponent(start)}`, {
            headers: {
              ...(session?.role ? { 'x-demo-role': session.role } : {}),
              ...(session?.token ? { authorization: `Bearer ${session.token}` } : {}),
            },
          }).then(async (res) => {
            if (!res.ok) return
            const blob = await res.blob()
            const url = URL.createObjectURL(blob)
            const link = document.createElement('a')
            link.href = url
            link.download = 'payout.csv'
            link.click()
            URL.revokeObjectURL(url)
          })
        }}>Download CSV</button>
        <button className="btn secondary inline" type="button" data-testid="payout-print" onClick={() => window.print()}>Print stub</button>
      </div>
      <div className="between">
        <button className="btn secondary inline" type="button" onClick={() => setStart(addDays(start, -7))}>Previous week</button>
        <strong>{weekdayShort(start)} {formatDay(start, false)} – {formatDay(report.end, false)}</strong>
        <button className="btn secondary inline" type="button" onClick={() => setStart(addDays(start, 7))}>Next week</button>
      </div>
      <h2>Mister Brush Sunday settlement</h2>
      <p className="muted">Mister Brush is owed {Math.round(data.settings.misterBrushSplit * 100)}% of what was actually collected. This partner split stays on Sunday and is not shown to technicians. Uncollected jobs are listed and not owed yet.</p>
      <section className="stats" data-testid="mb-weekly-breakdown">
        <article className="stat"><span>Collected</span><b className="money">{money(report.collected)}</b></article>
        <article className="stat"><span>Mister Brush share</span><b className="money">{money(report.owed)}</b></article>
        <article className="stat"><span>Tech pay</span><b className="money">{money(report.techPay)}</b></article>
        <article className="stat"><span>Owner keeps</span><b className="money">{money(report.ownerKeeps)}</b></article>
      </section>
      {report.rows.length === 0 && report.settled.length === 0 && <p className="muted">No Mister Brush jobs this week.</p>}
      {report.settled.map((job) => {
        const customer = data.customers.find((item) => item.id === job.customerId)
        return (
          <article key={job.id} className="card" data-testid={`settled-${job.id}`}>
            <div className="between"><strong>{customer?.name}</strong><span>{SETTLED_OUTSIDE_APP}</span></div>
            <p className="muted">{formatDay(job.date, false)}</p>
          </article>
        )
      })}
      {report.rows.map((row) => {
        const customer = data.customers.find((item) => item.id === row.job.customerId)
        return (
          <article key={row.job.id} className="card" data-testid={`mb-row-${row.job.id}`}>
            <div className="between"><strong>{customer?.name}</strong><span className="money">MB {money(row.owed)}</span></div>
            <p className="muted">{formatDay(row.job.date, false)} · {row.techName} · collected {money(row.money.paidAmount)} · {row.money.state}</p>
            <p className="small muted">Mister Brush {money(row.owed)} · Tech pay {money(row.techPay)} · Owner keeps {money(row.ownerKeeps)}</p>
          </article>
        )
      })}
      {report.marked ? (
        <p className="card">{report.marked.note}</p>
      ) : (
        <button className="btn" type="button" disabled={save.pending} onClick={() => save.run(() => save.post('/api/settlements', { start: report.start, end: report.end }))}>
          {data.sampleData ? 'Mark this Sunday settled (demo)' : 'Mark this Sunday settled'}
        </button>
      )}
      <ActionError message={save.error} />
    </div>
  )
}

export function CatalogScreen() {
  return (
    <div style={{ marginTop: 16 }}>
      <h1>Service catalog</h1>
      <PriceList editing />
    </div>
  )
}

export function SettingsPage() {
  usePage('Settings')
  const { data } = useData()
  const { session } = useSession()
  const save = useSave()
  const [settings, setSettings] = useState(data.settings)
  const [saved, setSaved] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const dirty = JSON.stringify(settings) !== JSON.stringify(data.settings)
  useEffect(() => {
    if (!dirty) setSettings(data.settings)
  }, [data.settings, dirty])
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>Settings</h1>
      {session?.role === 'owner' && <GoogleAllow techs={data.techs} />}
      {session?.role === 'owner' && <MbSyncLog />}
      <form
        className="card stack"
        onSubmit={async (event) => {
          event.preventDefault()
          setSaved(false)
          const ok = await save.run(() => save.patch('/api/settings', settings))
          if (ok) setSaved(true)
        }}
      >
        <label className="row">
          <input type="checkbox" checked={settings.collectOnSite} onChange={(event) => setSettings({ ...settings, collectOnSite: event.target.checked })} style={{ width: 22, height: 22 }} />
          <span>Technicians collect payment on site. Invoice links stay available.</span>
        </label>
        <p className="muted">{PAYMENT_POLICY}</p>
        <label className="field">Zelle name<input value={settings.zelleName} onChange={(event) => setSettings({ ...settings, zelleName: event.target.value })} /></label>
        <label className="field">Zelle tag
          <input
            value={settings.zelleContact}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => setSettings({ ...settings, zelleContact: event.target.value })}
          />
        </label>
        <p className="small muted">The tag on the bank account. Do not enter an email.</p>
        <label className="field">Zelle note<GrowTextarea value={settings.zelleMemo} onChange={(event) => setSettings({ ...settings, zelleMemo: event.target.value })} /></label>
        <p className="small muted">Credit card surcharge follows processing cost, rounded to the cent, and never more than 3% of the job. It stays off until SURCHARGE_ENABLED is on. Debit, prepaid, cash, Zelle, and financing have no surcharge. Tips are not surcharged. The price book does not include this fee, and there is no cash discount on top of it.</p>
        <label className="field">Pay over time from
          <DecimalInput value={settings.payOverTimeMinimum} onCommit={(payOverTimeMinimum) => setSettings({ ...settings, payOverTimeMinimum })} />
        </label>
        <p className="small muted">Estimates and pay links at or over this amount show “Pay over time available.” The default is $500.</p>
        <label className="field">Tap to Pay provider
          <select
            data-testid="tap-provider"
            value={settings.tapToPayProvider ?? 'stripe_terminal'}
            onChange={(event) => setSettings({ ...settings, tapToPayProvider: event.target.value === 'stripe_dashboard' ? 'stripe_dashboard' : event.target.value === 'payment_for_stripe' ? 'payment_for_stripe' : 'stripe_terminal' })}
          >
            <option value="stripe_terminal">Stripe Terminal</option>
            <option value="stripe_dashboard">Stripe Dashboard app</option>
            <option value="payment_for_stripe">Payment for Stripe</option>
          </select>
        </label>
        <p className="small muted">TAP_APP on the server picks the default. Stripe Terminal is the default. Payment for Stripe stays available as an option.</p>
        <label className="field">Invoice and estimate message
          <GrowTextarea value={settings.documentMessage ?? ''} onChange={(event) => setSettings({ ...settings, documentMessage: event.target.value })} />
        </label>
        <p className="small muted">The tech can edit this before sending. &lt;First&gt; becomes the customer’s first name. Nothing is sent until the tech presses Send.</p>
        <label className="field">Mister Brush split (0.5 is 50%)
          <DecimalInput value={settings.misterBrushSplit} onCommit={(misterBrushSplit) => setSettings({ ...settings, misterBrushSplit })} />
        </label>
        <label className="field">Tech payout day
          <select value={settings.payoutWeekday ?? 'monday'} onChange={(event) => setSettings({ ...settings, payoutWeekday: event.target.value as typeof settings.payoutWeekday })}>
            <option value="monday">Monday</option>
            <option value="tuesday">Tuesday</option>
            <option value="wednesday">Wednesday</option>
            <option value="thursday">Thursday</option>
            <option value="friday">Friday</option>
            <option value="saturday">Saturday</option>
            <option value="sunday">Sunday</option>
          </select>
        </label>
        <p className="small muted">The pay week runs Monday through Sunday. That week’s tech payout is the following payout day. The default is Monday. Mister Brush stays settled on Sunday.</p>
        <label className="field">Review link (test)
          <input value={settings.reviewUrl} onChange={(event) => setSettings({ ...settings, reviewUrl: event.target.value })} />
        </label>
        <ActionError message={save.error} />
        <div className="between">
          <button className="btn inline" type="submit" disabled={!dirty || save.pending}>{save.pending ? 'Saving…' : 'Save settings'}</button>
          {saved && !dirty && <span className="chip" data-testid="settings-saved">Saved</span>}
          {dirty && <span className="small muted">Unsaved changes</span>}
        </div>
      </form>
      <section className="card stack">
        <h2>Not connected</h2>
        <p><strong>HighLevel CRM.</strong> Two-way sync is built and stays off. Nothing is sent, and no customer message is sent.</p>
        <p><strong>Google Calendar.</strong> Jobs stay in this app until a calendar adapter is turned on.</p>
        <p><strong>Stripe.</strong> Techs take Tap to Pay in Payment for Stripe, or in the Stripe Dashboard app if that provider is selected. This app marks the job paid only after Stripe confirms the charge. The practice tap is still on the phone.</p>
        <Link className="btn secondary" to="/office/unmatched">Unmatched payments</Link>
        <Link className="btn secondary" to="/office/go-live">Setup checklist</Link>
        <Link className="btn secondary" to="/office/customers">Import CRM history</Link>
        <Link className="btn secondary" to="/office/crm">CRM dry-run</Link>
        <Link className="btn secondary" to="/office/calendar">Calendar dry-run</Link>
        <Link className="btn secondary" to="/office/users">Logins</Link>
        <Link className="btn secondary" to="/office/report-problem" data-testid="report-problem">Report a problem</Link>
        {session?.role === 'owner' && <Link className="btn secondary" to="/office/audit">Audit log</Link>}
        {session?.role === 'owner' && <Link className="btn secondary" to="/office/problems">Problem reports</Link>}
        {session?.role === 'owner' && <Link className="btn secondary" to="/office/errors">Error log</Link>}
        {session?.role === 'owner' && <Link className="btn secondary" to="/office/export">Export CSV</Link>}
      </section>
      <section className="card stack">
        <h2>Appearance</h2>
        <ThemeSwitch />
      </section>
      <section className="card stack">
        <h2>Business</h2>
        <p>{BRAND.legalName}</p>
        <p>{BRAND.phone}</p>
        <p>{BRAND.email}</p>
      </section>
      {data.sampleData === true && <section className="card stack">
        <h2>Reset sample data</h2>
        <p className="muted">Puts the fictional Atlanta day back the way it started.</p>
        {!confirm ? (
          <button className="btn danger" type="button" onClick={() => setConfirm(true)}>Reset sample data</button>
        ) : (
          <button className="btn danger" type="button" disabled={save.pending} onClick={() => save.run(() => save.post('/api/demo/reset'))}>Yes, reset the demo</button>
        )}
      </section>}
      <nav className="stack phone-only">
        <Link to="/office/customers">Customers</Link>
        <Link to="/office/team">Team</Link>
        <Link to="/office/settlement">{payoutWeekdayLabel(data.settings.payoutWeekday)} payout</Link>
        <Link to="/office/catalog">Service catalog</Link>
        <Link to="/office/admin">Admin</Link>
        <Link to="/office/jobs/new">New job</Link>
      </nav>
      <SignOutCard />
    </div>
  )
}
