import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BRAND, PAYMENT_POLICY } from '../shared/brand.ts'
import { addDays, formatDay, formatTime, money, weekdayShort, weekRange } from '../shared/format.ts'
import { isMaterialsCategory, techIdForZip } from '../shared/payRules.ts'
import { dashboard, jobMoney, jobPrice, settlementReport, techStatement } from '../shared/selectors.ts'
import type { Job, JobSource, JobStatus } from '../shared/types.ts'
import { useData, useSave } from './data.tsx'
import { useSession } from './session.tsx'
import { PriceList, Statement } from './extras.tsx'
import { DecimalInput } from './numberField.tsx'
import { ThemeSwitch } from './theme.tsx'
import { PayChip, StatusChip, usePage } from './ui.tsx'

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
  const attention = data.jobs.filter((job) => job.status === 'completed' && jobMoney(data, job).balance > 0)
  const unassigned = data.jobs.filter((job) => job.date === data.today && !job.techId)
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <div>
        <h1>This week</h1>
        <p className="muted">{formatDay(board.weekStart)} – {formatDay(board.weekEnd)} · sample dollars</p>
      </div>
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
        {attention.length === 0 && unassigned.length === 0 && <p className="muted">Nothing is waiting.</p>}
      </section>
    </div>
  )
}

function JobLine({ job, note }: { job: Job; note: string }) {
  const { data } = useData()
  const customer = data.customers.find((item) => item.id === job.customerId)
  return (
    <Link className="card" to={`/office/jobs/${job.id}`}>
      <div className="between"><strong>{customer?.name}</strong><span>{note}</span></div>
      <p className="muted">{formatDay(job.date, false)} · {formatTime(job.start)} · {money(jobPrice(job))}</p>
    </Link>
  )
}

export function Dispatch() {
  usePage('Dispatch')
  const { data } = useData()
  const [params, setParams] = useSearchParams()
  const date = params.get('date') || data.today
  const [over, setOver] = useState<string | null>(null)
  const [filter, setFilter] = useState('all')
  const save = useSave()
  const jobs = data.jobs.filter((job) => job.date === date).sort((a, b) => a.start.localeCompare(b.start))
  const columns = [{ id: '', name: 'Unassigned', color: '#526879' }, ...data.techs.map((tech) => ({ id: tech.id, name: tech.name, color: tech.color }))]

  function assign(jobId: string, techId: string) {
    void save.run(() => save.patch(`/api/jobs/${jobId}`, { techId: techId || null }))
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
      <div className="between">
        <button className="btn secondary inline" type="button" onClick={() => move(addDays(date, -1))}>Previous</button>
        <strong>{formatDay(date)}</strong>
        <button className="btn secondary inline" type="button" onClick={() => move(addDays(date, 1))}>Next</button>
      </div>
      <div className="chips phone-only">
        <button type="button" className="chip" onClick={() => setFilter('all')}>All</button>
        {columns.map((column) => (
          <button key={column.id || 'none'} type="button" className="chip" onClick={() => setFilter(column.id || 'none')}>{column.name.split(' ')[0]}</button>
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
              {list.map((job) => <DispatchCard key={job.id} job={job} onAssign={assign} />)}
              {list.length === 0 && <p className="muted small">Drop a job here.</p>}
            </section>
          )
        })}
      </div>
      {save.error && <p className="error">{save.error}</p>}
    </div>
  )
}

function DispatchCard({ job, onAssign }: { job: Job; onAssign: (jobId: string, techId: string) => void }) {
  const { data } = useData()
  const customer = data.customers.find((item) => item.id === job.customerId)
  const summary = jobMoney(data, job)
  return (
    <article className="card" style={{ marginBottom: 8 }} draggable onDragStart={(event) => event.dataTransfer.setData('text/plain', job.id)}>
      <Link to={`/office/jobs/${job.id}`}>
        <strong>{formatTime(job.start)} · {customer?.name}</strong>
        <p className="muted">{job.lines.map((line) => line.name).join(', ')}</p>
      </Link>
      <div className="chips" style={{ margin: '6px 0' }}>
        <StatusChip status={job.status} />
        <PayChip state={summary.state} />
        {job.source === 'mister_brush' && <span className="chip badge">Mister Brush - do not text</span>}
      </div>
      <label className="field">Assign
        <select value={job.techId ?? ''} onChange={(event) => onAssign(job.id, event.target.value)} data-testid={`assign-${job.id}`}>
          <option value="">Unassigned</option>
          {data.techs.map((tech) => <option key={tech.id} value={tech.id}>{tech.name}</option>)}
        </select>
      </label>
    </article>
  )
}

type LineDraft = { id?: string; catalogId: string | null; name: string; price: number; partsMaterials: boolean }

export function JobForm() {
  usePage('Job')
  const { id } = useParams()
  const [params] = useSearchParams()
  const { data } = useData()
  const save = useSave()
  const navigate = useNavigate()
  const job = data.jobs.find((item) => item.id === id)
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
  const [lines, setLines] = useState<LineDraft[]>(job?.lines.map((line) => ({ id: line.id, catalogId: line.catalogId, name: line.name, price: line.price, partsMaterials: line.partsMaterials })) ?? [])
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
    setLines(job.lines.map((line) => ({ id: line.id, catalogId: line.catalogId, name: line.name, price: line.price, partsMaterials: line.partsMaterials })))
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
    let nextCustomer = customerId
    if (customerId === 'new') {
      const area = AREAS.find((item) => item.name === fresh.area) ?? AREAS[0]
      const created = await save.run(() => save.post<{ id: string }>('/api/customers', { ...fresh, neighborhood: fresh.area, lat: area.lat, lng: area.lng, email: '' }))
      if (!created) return
      nextCustomer = created.id
    }
    const payload = { customerId: nextCustomer, date, start, end, techId: techId || null, source, status, customerNotes, officeNotes, lines }
    const result = await save.run(() => job ? save.patch<{ id: string }>(`/api/jobs/${job.id}`, payload) : save.post<{ id: string }>('/api/jobs', payload))
    if (result) navigate(`/office/jobs/${result.id}`)
  }

  const activity = data.activity.filter((item) => item.jobId === job?.id).slice().reverse()

  return (
    <form className="stack" style={{ marginTop: 16 }} onSubmit={onSubmit}>
      <div className="between">
        <h1>{job ? 'Edit job' : 'New job'}</h1>
        {job && <Link to={`/jobs/${job.id}`}>Open tech view</Link>}
      </div>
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
      <label className="field">Technician
        <select value={techId} onChange={(event) => { setTechTouched(true); setTechId(event.target.value) }}>
          <option value="">Unassigned</option>
          {data.techs.map((tech) => <option key={tech.id} value={tech.id}>{tech.name}</option>)}
        </select>
      </label>
      {!job && suggestedName && <p className="small muted">Suggested from ZIP {zip}: {suggestedName}. The office can pick someone else.</p>}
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
        {lines.map((line, index) => (
          <div className="between" key={`${line.name}-${index}`}>
            <span>{line.name}{(() => { const item = data.catalog.find((entry) => entry.id === line.catalogId); return !line.catalogId || (item && item.price !== line.price) ? ' · changed from standard' : '' })()}</span>
            <DecimalInput value={line.price} onCommit={(price) => setLines(lines.map((item, i) => i === index ? { ...item, price } : item))} />
            <label className="row">
              <input type="checkbox" checked={line.partsMaterials} onChange={(event) => setLines(lines.map((item, i) => i === index ? { ...item, partsMaterials: event.target.checked } : item))} />
              <span>Parts / materials</span>
            </label>
            <button className="btn ghost" type="button" onClick={() => setLines(lines.filter((_, i) => i !== index))}>Remove</button>
          </div>
        ))}
        <select
          value=""
          onChange={(event) => {
            const item = data.catalog.find((entry) => entry.id === event.target.value)
            if (!item) return
            setLines([...lines, { catalogId: item.id, name: item.name, price: item.price, partsMaterials: isMaterialsCategory(item.category) }])
          }}
        >
          <option value="">Add from catalog</option>
          {data.catalog.filter((item) => item.active !== false).map((item) => <option key={item.id} value={item.id}>{item.name} · {money(item.price)}</option>)}
        </select>
      </div>
      <label className="field">Visit note<textarea value={customerNotes} onChange={(event) => setCustomerNotes(event.target.value)} /></label>
      <label className="field">Office note<textarea value={officeNotes} onChange={(event) => setOfficeNotes(event.target.value)} /></label>
      {save.error && <p className="error">{save.error}</p>}
      <button className="btn" type="submit" disabled={save.pending || lines.length === 0}>Save job</button>
      {job && (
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
      {activity.length > 0 && (
        <section className="stack">
          <h2>Activity</h2>
          {activity.map((item) => <p key={item.id} className="muted">{item.text}</p>)}
        </section>
      )}
    </form>
  )
}

export function TeamPage() {
  usePage('Team')
  const { data } = useData()
  const save = useSave()
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>Team</h1>
      <p className="muted">Pay methods are set on Admin, separately for each technician. Mister Brush’s half comes off first.</p>
      {data.techs.map((tech) => {
        const statement = techStatement(data, tech.id)
        const todayCount = data.jobs.filter((job) => job.date === data.today && job.techId === tech.id).length
        return (
          <article key={tech.id} className="card stack">
            <div className="between">
              <h2>{tech.name}</h2>
              <span className="chip">{Math.round(tech.commissionRate * 100)}%</span>
            </div>
            <p className="muted">{todayCount} jobs today · balance {money(statement?.balance ?? 0)}</p>
            <label className="field">Commission percent
              <input
                inputMode="decimal"
                defaultValue={Math.round(tech.commissionRate * 100)}
                onBlur={(event) => {
                  const commissionPercent = Number(event.target.value)
                  if (commissionPercent !== Math.round(tech.commissionRate * 100)) {
                    void save.run(() => save.patch(`/api/techs/${tech.id}`, { commissionPercent }))
                  }
                }}
              />
            </label>
            <Link to={`/office/techs/${tech.id}`}>Open balance</Link>
          </article>
        )
      })}
      {save.error && <p className="error">{save.error}</p>}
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
    return job.status === 'completed' && summary.balance > 0 && summary.state !== 'pending'
  })
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>Money</h1>
      <p className="muted">{PAYMENT_POLICY}</p>
      <Link className="btn secondary" to="/office/unmatched">Unmatched payments</Link>
      <h2>Zelle waiting on the bank</h2>
      <p className="muted">Only the office confirms a Zelle deposit. The invoice is created after that confirmation.</p>
      {pending.length === 0 && <p className="muted">No Zelle payments are waiting.</p>}
      {pending.map((payment) => {
        const job = data.jobs.find((item) => item.id === payment.jobId)
        const customer = data.customers.find((item) => item.id === job?.customerId)
        return (
          <article key={payment.id} className="card stack">
            <div className="between"><strong>{customer?.name}</strong><span className="money">{money(payment.amount + payment.tip)}</span></div>
            <p className="muted">{payment.reference}</p>
            <div className="btn-row">
              {(session?.role === 'owner' || session?.role === 'office') && <button className="btn" type="button" data-testid="confirm-zelle" disabled={save.pending} onClick={() => save.run(() => save.post(`/api/payments/${payment.id}/resolve`, { action: 'confirm' }))}>Confirm Zelle received</button>}
              <button className="btn secondary" type="button" disabled={save.pending} onClick={() => save.run(() => save.post(`/api/payments/${payment.id}/resolve`, { action: 'clear' }))}>Not received</button>
            </div>
          </article>
        )
      })}
      <h2>Completed and unpaid</h2>
      {openJobs.map((job) => <JobLine key={job.id} job={job} note={money(jobMoney(data, job).balance)} />)}
      <h2>Tech balances</h2>
      {data.techs.map((tech) => (
        <Link key={tech.id} className="card" to={`/office/techs/${tech.id}`}>
          <div className="between"><strong>{tech.name}</strong><span className="money">{money(techStatement(data, tech.id)?.balance ?? 0)}</span></div>
        </Link>
      ))}
      <Link className="btn secondary" to="/office/settlement">Sunday settlement</Link>
      {save.error && <p className="error">{save.error}</p>}
    </div>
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
          })}>Attach to job</button>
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
        })}>Mark paid</button>
      </section>
      {save.error && <p className="error">{save.error}</p>}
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
  usePage('Settlement')
  const { data } = useData()
  const save = useSave()
  const initial = weekRange(data.today)
  const [start, setStart] = useState(initial.start)
  const report = settlementReport(data, start, addDays(start, 6))
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>Sunday settlement</h1>
      <p className="muted">Mister Brush is owed {Math.round(data.settings.misterBrushSplit * 100)}% of what was actually collected. Uncollected jobs are listed and not owed yet.</p>
      <div className="between">
        <button className="btn secondary inline" type="button" onClick={() => setStart(addDays(start, -7))}>Previous week</button>
        <strong>{weekdayShort(start)} {formatDay(start, false)} – {formatDay(report.end, false)}</strong>
        <button className="btn secondary inline" type="button" onClick={() => setStart(addDays(start, 7))}>Next week</button>
      </div>
      <section className="stats">
        <article className="stat"><span>Collected</span><b className="money">{money(report.collected)}</b></article>
        <article className="stat"><span>Owed to Mister Brush</span><b className="money">{money(report.owed)}</b></article>
      </section>
      {report.rows.length === 0 && <p className="muted">No Mister Brush jobs this week.</p>}
      {report.rows.map((row) => {
        const customer = data.customers.find((item) => item.id === row.job.customerId)
        return (
          <article key={row.job.id} className="card">
            <div className="between"><strong>{customer?.name}</strong><span className="money">{money(row.owed)}</span></div>
            <p className="muted">{formatDay(row.job.date, false)} · collected {money(row.money.paidAmount)} · {row.money.state}</p>
          </article>
        )
      })}
      {report.marked ? (
        <p className="card">{report.marked.note}</p>
      ) : (
        <button className="btn" type="button" disabled={save.pending} onClick={() => save.run(() => save.post('/api/settlements', { start: report.start, end: report.end }))}>
          Mark this Sunday settled (demo)
        </button>
      )}
      {save.error && <p className="error">{save.error}</p>}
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
  const [confirm, setConfirm] = useState(false)
  useEffect(() => setSettings(data.settings), [data.settings])
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>Settings</h1>
      <form
        className="card stack"
        onSubmit={(event) => {
          event.preventDefault()
          void save.run(() => save.patch('/api/settings', settings))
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
        <label className="field">Zelle note<textarea value={settings.zelleMemo} onChange={(event) => setSettings({ ...settings, zelleMemo: event.target.value })} /></label>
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
          <textarea value={settings.documentMessage ?? ''} onChange={(event) => setSettings({ ...settings, documentMessage: event.target.value })} />
        </label>
        <p className="small muted">The tech can edit this before sending. &lt;First&gt; becomes the customer’s first name. Nothing is sent until the tech presses Send.</p>
        <label className="field">Mister Brush split (0.5 is 50%)
          <DecimalInput value={settings.misterBrushSplit} onCommit={(misterBrushSplit) => setSettings({ ...settings, misterBrushSplit })} />
        </label>
        <label className="field">Review link (test)
          <input value={settings.reviewUrl} onChange={(event) => setSettings({ ...settings, reviewUrl: event.target.value })} />
        </label>
        {save.error && <p className="error">{save.error}</p>}
        <button className="btn" type="submit" disabled={save.pending}>Save settings</button>
      </form>
      <section className="card stack">
        <h2>Not connected</h2>
        <p><strong>HighLevel CRM.</strong> Two-way sync is built and stays off. Nothing is sent, and no customer message is sent.</p>
        <p><strong>Google Calendar.</strong> Jobs stay in this app until a calendar adapter is turned on.</p>
        <p><strong>Stripe.</strong> Techs take Tap to Pay in Payment for Stripe, or in the Stripe Dashboard app if that provider is selected. This app marks the job paid only after Stripe confirms the charge. The practice tap is still on the phone.</p>
        <Link className="btn secondary" to="/office/unmatched">Unmatched payments</Link>
        <Link className="btn secondary" to="/office/go-live">Setup checklist</Link>
        <Link className="btn secondary" to="/office/crm">CRM dry-run</Link>
        <Link className="btn secondary" to="/office/calendar">Calendar dry-run</Link>
        <Link className="btn secondary" to="/office/users">Logins</Link>
        {session?.role === 'owner' && <Link className="btn secondary" to="/office/audit">Audit log</Link>}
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
      <section className="card stack">
        <h2>Reset sample data</h2>
        <p className="muted">Puts the fictional Atlanta day back the way it started.</p>
        {!confirm ? (
          <button className="btn danger" type="button" onClick={() => setConfirm(true)}>Reset sample data</button>
        ) : (
          <button className="btn danger" type="button" disabled={save.pending} onClick={() => save.run(() => save.post('/api/demo/reset'))}>Yes, reset the demo</button>
        )}
      </section>
      <nav className="stack phone-only">
        <Link to="/office/team">Team</Link>
        <Link to="/office/settlement">Sunday settlement</Link>
        <Link to="/office/catalog">Service catalog</Link>
        <Link to="/office/admin">Admin</Link>
        <Link to="/office/jobs/new">New job</Link>
      </nav>
    </div>
  )
}
