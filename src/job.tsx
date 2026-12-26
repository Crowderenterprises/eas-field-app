import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { BRAND, PHOTO_LABELS } from '../shared/brand.ts'
import { directionLinks, formatAddress, formatDay, formatTime, formatWhen, formatWindow, money, NEXT_STATUS, PREV_STATUS } from '../shared/format.ts'
import { reviewPreview } from '../shared/preview.ts'
import { isDnd, jobMoney, openShift } from '../shared/selectors.ts'
import type { Job, JobLine } from '../shared/types.ts'
import { useData, useSave } from './data.tsx'
import { useSession } from './session.tsx'
import { ContactLine, PayChip, StatusChip, usePage } from './ui.tsx'

function JobLineEdit({ jobId, line, office }: { jobId: string; line: JobLine; office: boolean }) {
  const save = useSave()
  const [price, setPrice] = useState(String(line.price))
  const [quantity, setQuantity] = useState(String(line.quantity ?? 1))
  const [parts, setParts] = useState(line.partsMaterials)
  return (
    <form className="stack" style={{ margin: '6px 0 10px' }} onSubmit={(event) => {
      event.preventDefault()
      void save.run(() => save.post(`/api/jobs/${jobId}/lines`, { lines: [{ id: line.id, price: Number(price), quantity: Number(quantity), ...(office ? { partsMaterials: parts } : {}) }] }))
    }}>
      <div className="row">
        <input aria-label={`${line.name} quantity`} value={quantity} onChange={(event) => setQuantity(event.target.value)} style={{ width: 64 }} />
        <input aria-label={`${line.name} price`} value={price} onChange={(event) => setPrice(event.target.value)} style={{ width: 88 }} />
        <button className="btn secondary" type="submit" disabled={save.pending}>Update this job only</button>
      </div>
      {office ? (
        <label className="row">
          <input type="checkbox" checked={parts} onChange={(event) => setParts(event.target.checked)} />
          <span>Parts / materials</span>
        </label>
      ) : line.partsMaterials ? <p className="small muted">Parts / materials. The office sets this flag.</p> : null}
    </form>
  )
}

function CustomLine({ jobId }: { jobId: string }) {
  const save = useSave()
  const [name, setName] = useState('')
  const [price, setPrice] = useState('')
  return (
    <form className="stack" style={{ marginTop: 12 }} onSubmit={(event) => {
      event.preventDefault()
      void save.run(() => save.post(`/api/jobs/${jobId}/lines`, { lines: [{ name, price: Number(price), quantity: 1 }] })).then(() => {
        setName('')
        setPrice('')
      })
    }}>
      <p className="small muted">A custom line stays on this job only. The standard price book does not change.</p>
      <input placeholder="Custom line" value={name} onChange={(event) => setName(event.target.value)} />
      <input placeholder="Price" inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} />
      <button className="btn secondary" type="submit" disabled={save.pending || !name || !price}>Add custom line</button>
    </form>
  )
}

function useCrewJobs(mode: 'today' | 'upcoming' | 'past') {
  const { data } = useData()
  const { session } = useSession()
  let jobs = data.jobs.slice()
  if (session?.role === 'technician') jobs = jobs.filter((job) => job.techId === session.techId)
  if (mode === 'today') jobs = jobs.filter((job) => job.date === data.today)
  if (mode === 'upcoming') jobs = jobs.filter((job) => job.date > data.today)
  if (mode === 'past') jobs = jobs.filter((job) => job.date < data.today)
  jobs.sort((a, b) => (mode === 'past' ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)) || a.start.localeCompare(b.start))
  return { data, jobs, session }
}

export function JobsHome({ mode }: { mode: 'today' | 'upcoming' | 'past' }) {
  const title = mode === 'today' ? 'Today' : mode === 'upcoming' ? 'Upcoming' : 'Past'
  usePage(title)
  const { data, jobs, session } = useCrewJobs(mode)
  const shift = session?.role === 'technician' ? openShift(data, session.techId) : null
  const groups = new Map<string, Job[]>()
  for (const job of jobs) {
    const list = groups.get(job.date) ?? []
    list.push(job)
    groups.set(job.date, list)
  }

  return (
    <div className="pad stack">
      <nav className="seg" aria-label="Job days">
        <Link to="/today" className={mode === 'today' ? 'active' : ''}>Today</Link>
        <Link to="/upcoming" className={mode === 'upcoming' ? 'active' : ''}>Upcoming</Link>
        <Link to="/past" className={mode === 'past' ? 'active' : ''}>Past</Link>
      </nav>
      {mode === 'today' && session?.role === 'technician' && (
        <Link to="/clock" className="card" data-testid="clock-strip">
          <strong>{shift ? 'Clocked in' : 'Not clocked in'}</strong>
          <p className="muted">{shift ? `Since ${formatTimeLabel(shift.inAt)}` : 'Tap to clock in for the day.'}</p>
        </Link>
      )}
      {session?.role !== 'technician' && <p className="muted">Showing every technician. Switch to a tech for one route.</p>}
      {jobs.length === 0 && (
        <div className="card">
          <h2>{mode === 'today' ? 'Nothing on the list today.' : mode === 'upcoming' ? 'No upcoming jobs.' : 'No past jobs yet.'}</h2>
          <p className="muted">The office can add one from the dispatch board.</p>
        </div>
      )}
      {[...groups.entries()].map(([date, list]) => (
        <section className="stack" key={date}>
          {mode !== 'today' && <h2>{formatDay(date)}</h2>}
          {list.map((job) => <JobCard key={job.id} job={job} />)}
        </section>
      ))}
    </div>
  )
}

function formatTimeLabel(iso: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
}

export function JobCard({ job }: { job: Job }) {
  const { data } = useData()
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
        <PayChip state={summary.state} />
        {job.source === 'mister_brush' && <span className="chip badge">Mister Brush</span>}
        {tech && <span className="chip">{tech.name.split(' ')[0]}</span>}
      </div>
    </Link>
  )
}

export function JobDetail() {
  usePage('Job', true)
  const { id = '' } = useParams()
  const { data } = useData()
  const { session } = useSession()
  const save = useSave()
  const navigate = useNavigate()
  const job = data.jobs.find((item) => item.id === id)
  if (!job) return <div className="pad"><h1>That job isn’t in the sample data.</h1></div>
  const customer = data.customers.find((item) => item.id === job.customerId)
  const summary = jobMoney(data, job)
  const address = customer ? formatAddress(customer) : ''
  const links = directionLinks(address)
  const next = NEXT_STATUS[job.status]
  const prev = PREV_STATUS[job.status]
  const dnd = isDnd(job)
  const photos = data.photos.filter((photo) => photo.jobId === job.id)
  const checks = job.lines.reduce((sum, line) => sum + line.checklist.length, 0)
  const done = job.lines.reduce((sum, line) => sum + line.checklist.filter((item) => item.done).length, 0)

  async function setStatus(status: Job['status']) {
    const result = await save.run(() => save.post(`/api/jobs/${job!.id}/status`, { status }))
    if (result && status === 'completed' && summary.state !== 'paid') navigate(`/jobs/${job!.id}/pay`)
  }

  const primaryLabel = next === 'on_my_way' ? 'On my way' : next === 'started' ? 'Start job' : next === 'completed' ? 'Complete job' : summary.state === 'paid' ? 'View receipt' : 'Collect payment'

  return (
    <div className="pad stack">
      <section className="card hero">
        <div className="chips">
          <StatusChip status={job.status} />
          <PayChip state={summary.state} />
          {dnd && <span className="chip badge">Mister Brush</span>}
        </div>
        <h2>{customer?.name}</h2>
        <p>{address}</p>
        <p className="muted">{formatDay(job.date)} · {formatWindow(job.start, job.end)}</p>
        <p className="money" style={{ fontSize: '1.8rem', fontWeight: 750 }}>{money(summary.balance > 0 ? summary.balance : summary.price)}</p>
        <p className="muted">{summary.state === 'paid' ? 'Paid' : `${money(summary.balance)} still open`}</p>
        {next ? (
          <button className="btn" type="button" disabled={save.pending} onClick={() => setStatus(next)} data-testid="status-next">
            {primaryLabel}
          </button>
        ) : (
          <Link className="btn" to={`/jobs/${job.id}/pay`} data-testid="status-next">{primaryLabel}</Link>
        )}
        {next === 'on_my_way' && <p className="small muted">On my way is a status only. No text is sent.</p>}
        {dnd && <p className="small">Mister Brush job. Do not text this customer.</p>}
        {job.status === 'completed' && !dnd && (
          <a className="btn secondary" href={data.settings.reviewUrl} target="_blank" rel="noreferrer">Leave us a review</a>
        )}
        {prev && (
          <button className="btn ghost" type="button" disabled={save.pending} onClick={() => setStatus(prev)}>
            Step status back
          </button>
        )}
        {save.error && <p className="error">{save.error}</p>}
      </section>

      <section className="stack">
        <h2>Directions</h2>
        <div className="dir-grid">
          <a href={links.google} target="_blank" rel="noreferrer">Google</a>
          <a href={links.apple} target="_blank" rel="noreferrer">Apple</a>
          <a href={links.waze} target="_blank" rel="noreferrer">Waze</a>
        </div>
        <p className="tiny muted">Sample address. Opens the map app you pick.</p>
      </section>

      <section>
        <div className="between">
          <h2>Checklist</h2>
          <span className="muted">{done} of {checks}</span>
        </div>
        {job.lines.map((line) => (
          <div key={line.id}>
            <div className="between" style={{ paddingTop: 10 }}>
              <strong>{line.name}{line.changedFromStandard ? ' · changed from standard' : ''}</strong>
              <span className="money">{money(line.price)}</span>
            </div>
            <JobLineEdit jobId={job.id} line={line} office={session?.role === 'owner' || session?.role === 'office'} />
            {line.checklist.map((item) => (
              <button
                key={item.id}
                className="check-row"
                type="button"
                onClick={() => save.run(() => save.post(`/api/jobs/${job.id}/checklist`, { lineId: line.id, itemId: item.id, done: !item.done }))}
              >
                <span className={item.done ? 'box on' : 'box'}>{item.done ? '✓' : ''}</span>
                <span className={item.done ? 'done-label' : ''}>{item.label}</span>
              </button>
            ))}
          </div>
        ))}
        <CustomLine jobId={job.id} />
      </section>

      <section className="card">
        <Link className="link-row" to={`/jobs/${job.id}/photos`}>Photos <span className="muted">{photos.length}</span></Link>
        <Link className="link-row" to={`/jobs/${job.id}/notes`}>Notes</Link>
        <Link className="link-row" to={`/jobs/${job.id}/chat`}>Internal chat <span className="muted">{data.messages.filter((m) => m.jobId === job.id).length}</span></Link>
        <Link className="link-row" to={`/estimates/new?job=${job.id}&customer=${job.customerId}`}>Estimate</Link>
        <Link className="link-row" to={`/jobs/${job.id}/pay`}>Payment</Link>
        {dnd ? (
          <p className="link-row muted">No review text — Mister Brush job</p>
        ) : (
          <Link className="link-row" to={`/jobs/${job.id}/review`}>Ask for a review</Link>
        )}
        {customer && <Link className="link-row" to={`/customers/${customer.id}`}>Customer history</Link>}
        {session?.role !== 'technician' && <Link className="link-row" to={`/office/jobs/${job.id}`}>Office editor</Link>}
      </section>
      {(job.customerNotes || job.officeNotes) && (
        <section className="card stack">
          {job.customerNotes && <p>{job.customerNotes}</p>}
          {job.officeNotes && <p className="muted">Office: {job.officeNotes}</p>}
        </section>
      )}
      <ContactLine />
    </div>
  )
}

export function NotesPage() {
  usePage('Notes', true)
  const { id = '' } = useParams()
  const { data } = useData()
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
        void save.run(() => save.patch(`/api/jobs/${job.id}`, { customerNotes, officeNotes }))
      }}
    >
      <label className="field">Note for the visit
        <textarea value={customerNotes} onChange={(event) => setCustomerNotes(event.target.value)} />
      </label>
      <label className="field">Office note
        <textarea value={officeNotes} onChange={(event) => setOfficeNotes(event.target.value)} />
      </label>
      {save.error && <p className="error">{save.error}</p>}
      <button className="btn" type="submit" disabled={save.pending}>Save notes</button>
    </form>
  )
}

export function PhotosPage() {
  usePage('Photos', true)
  const { id = '' } = useParams()
  const { data } = useData()
  const save = useSave()
  const [label, setLabel] = useState<string>(PHOTO_LABELS[0])
  const [error, setError] = useState<string | null>(null)
  const photos = data.photos.filter((photo) => photo.jobId === id)

  async function onFile(kind: 'before' | 'after', file: File | undefined) {
    if (!file) return
    setError(null)
    try {
      const dataUrl = await compress(file)
      await save.run(() => save.post(`/api/jobs/${id}/photos`, { kind, label, dataUrl }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read that photo.')
    }
  }

  return (
    <div className="pad stack">
      <div className="chips">
        {PHOTO_LABELS.map((item) => (
          <button key={item} type="button" className="chip" style={{ border: item === label ? '2px solid var(--navy)' : '0' }} onClick={() => setLabel(item)}>
            {item}
          </button>
        ))}
      </div>
      <label className="btn">
        Add before photo
        <input hidden type="file" accept="image/*" capture="environment" onChange={(event) => onFile('before', event.target.files?.[0])} />
      </label>
      <label className="btn secondary">
        Add after photo
        <input hidden type="file" accept="image/*" capture="environment" onChange={(event) => onFile('after', event.target.files?.[0])} />
      </label>
      {(error || save.error) && <p className="error">{error || save.error}</p>}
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
    image.onerror = () => reject(new Error('Could not read that photo.'))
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
          <p>{message.body}</p>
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
          <textarea value={body} onChange={(event) => setBody(event.target.value)} />
        </label>
        {save.error && <p className="error">{save.error}</p>}
        <button className="btn" type="submit" disabled={save.pending}>Send to the crew</button>
      </form>
    </div>
  )
}

export function ReviewPage() {
  usePage('Review', true)
  const { id = '' } = useParams()
  const { data } = useData()
  const save = useSave()
  const [channel, setChannel] = useState<'sms' | 'email'>('sms')
  const job = data.jobs.find((item) => item.id === id)
  const customer = data.customers.find((item) => item.id === job?.customerId)
  if (!job || !customer) return <div className="pad">Job not found.</div>
  if (isDnd(job)) return <div className="pad stack"><h1>Do not text this customer.</h1><p>Mister Brush jobs stay quiet.</p></div>
  const preview = reviewPreview(channel, customer.name, data.settings.reviewUrl)
  const sent = data.reviews.filter((review) => review.jobId === job.id)
  return (
    <div className="pad stack">
      <p>Nothing is sent. This records the request in the demo.</p>
      <div className="seg">
        <button type="button" className={channel === 'sms' ? 'active' : ''} onClick={() => setChannel('sms')}>Text</button>
        <button type="button" className={channel === 'email' ? 'active' : ''} onClick={() => setChannel('email')}>Email</button>
      </div>
      <pre className="preview">{preview}</pre>
      {job.status !== 'completed' && <p className="muted">Finish the job before asking.</p>}
      {save.error && <p className="error">{save.error}</p>}
      <button
        className="btn"
        type="button"
        disabled={save.pending || job.status !== 'completed'}
        onClick={() => save.run(() => save.post('/api/reviews', { jobId: job.id, channel, preview }))}
      >
        Record request (demo)
      </button>
      {sent.map((review) => (
        <p key={review.id} className="muted">Recorded a {review.channel} preview. Not sent.</p>
      ))}
      <p className="small">{BRAND.name} · {BRAND.phone}</p>
    </div>
  )
}
