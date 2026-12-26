import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BRAND, PHOTO_LABELS } from '../shared/brand.ts'
import { directionLinks, formatAddress, formatDay, formatTime, formatWhen, formatWindow, money, NEXT_STATUS, PREV_STATUS, pilotWeekBounds, round2 } from '../shared/format.ts'
import { reviewPreview } from '../shared/preview.ts'
import { changeOrderDue, pendingChangeOrder } from '../shared/changeOrders.ts'
import { isDnd, jobMoney, openShift } from '../shared/selectors.ts'
import type { Job } from '../shared/types.ts'
import { api } from './api.ts'
import { useData, useSave } from './data.tsx'
import { useSession } from './session.tsx'
import { SignaturePad } from './signPad.tsx'
import { ContactLine, PayChip, StatusChip, usePage } from './ui.tsx'

function useCrewJobs(mode: 'week' | 'today' | 'upcoming' | 'past') {
  const { data } = useData()
  const { session } = useSession()
  let jobs = data.jobs.slice()
  if (session?.role === 'technician') jobs = jobs.filter((job) => job.techId === session.techId)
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
  const navigate = useNavigate()
  const { data, jobs, session } = useCrewJobs(mode)
  const shift = session?.role === 'technician' ? openShift(data, session.techId) : null
  const groups = new Map<string, Job[]>()
  for (const job of jobs) {
    const list = groups.get(job.date) ?? []
    list.push(job)
    groups.set(job.date, list)
  }

  useEffect(() => {
    if (data.sampleData === false && mode === 'today') navigate('/week', { replace: true })
  }, [data.sampleData, mode, navigate])

  return (
    <div className="pad stack">
      <nav className="seg" aria-label="Job days">
        <Link to="/week" className={mode === 'week' ? 'active' : ''}>Week</Link>
        <Link to="/today" className={mode === 'today' ? 'active' : ''}>Today</Link>
        <Link to="/upcoming" className={mode === 'upcoming' ? 'active' : ''}>Upcoming</Link>
        <Link to="/past" className={mode === 'past' ? 'active' : ''}>Past</Link>
      </nav>
      {mode === 'week' && <p className="muted">Monday to Sunday, this week and last week.</p>}
      {mode === 'today' && session?.role === 'technician' && (
        <Link to="/clock" className="card" data-testid="clock-strip">
          <strong>{shift ? 'Clocked in' : 'Not clocked in'}</strong>
          <p className="muted">{shift ? `Since ${formatTimeLabel(shift.inAt)}` : 'Tap to clock in for the day.'}</p>
        </Link>
      )}
      {session?.role !== 'technician' && <p className="muted">Showing every technician. Switch to a tech for one route.</p>}
      {jobs.length === 0 && (
        <div className="card">
          <h2>{mode === 'week' ? 'No jobs this week or last week.' : mode === 'today' ? 'Nothing on the list today.' : mode === 'upcoming' ? 'No upcoming jobs.' : 'No past jobs yet.'}</h2>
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
        {job.source === 'mister_brush' && <span className="chip badge">Mister Brush - do not text</span>}
        {tech && <span className="chip">{tech.name.split(' ')[0]}</span>}
      </div>
    </Link>
  )
}

export function JobDetail() {
  usePage('Job', true)
  const { id = '' } = useParams()
  const { data, reload } = useData()
  const { session } = useSession()
  const save = useSave()
  const navigate = useNavigate()
  const [linkNote, setLinkNote] = useState('')
  const job = data.jobs.find((item) => item.id === id)
  const summary = job ? jobMoney(data, job) : null
  const openBalance = summary?.balance ?? 0
  const payState = summary?.state ?? ''
  useEffect(() => {
    if (payState === 'paid' || openBalance <= 0) return
    const timer = window.setInterval(() => { void reload() }, 4000)
    return () => window.clearInterval(timer)
  }, [reload, openBalance, payState])
  if (!job || !summary) return <div className="pad"><h1>That job isn’t in the sample data.</h1></div>
  const customer = data.customers.find((item) => item.id === job.customerId)
  const address = customer ? formatAddress(customer) : ''
  const links = directionLinks(address)
  const next = NEXT_STATUS[job.status]
  const prev = PREV_STATUS[job.status]
  const dnd = isDnd(job)
  const photos = data.photos.filter((photo) => photo.jobId === job.id)
  const checks = job.lines.reduce((sum, line) => sum + line.checklist.length, 0)
  const done = job.lines.reduce((sum, line) => sum + line.checklist.filter((item) => item.done).length, 0)
  const signed = Boolean((job.paySignedAt && job.paySignName) || data.estimates.some((estimate) => estimate.status === 'signed' && (estimate.jobId === job.id || estimate.customerId === job.customerId)))
  const pendingOrder = pendingChangeOrder(data, job.id)
  const payable = summary.balance
  const lockedAdd = pendingOrder ? Math.max(0, round2(changeOrderDue(data, job) - payable)) : 0

  async function setStatus(status: Job['status']) {
    const result = await save.run(() => save.post(`/api/jobs/${job!.id}/status`, { status }))
    if (result && status === 'completed' && summary!.state !== 'paid') navigate(`/jobs/${job!.id}/pay`)
  }

  const primaryLabel = next === 'on_my_way' ? 'On my way' : next === 'started' ? 'Start job' : next === 'completed' ? 'Complete job' : summary.state === 'paid' ? 'View receipt' : 'Collect payment'

  return (
    <div className="pad stack">
      <section className="card hero">
        <div className="chips">
          <StatusChip status={job.status} />
          <PayChip state={summary.state} />
          {dnd && <span className="chip badge">Mister Brush - do not text</span>}
        </div>
        <h2>{customer?.name}</h2>
        <p>{address}</p>
        <p className="muted">{formatDay(job.date)} · {formatWindow(job.start, job.end)}</p>
        <p className="money" style={{ fontSize: '1.8rem', fontWeight: 750 }}>{money(payable > 0 ? payable : summary.price)}</p>
        <p className="muted">{payable > 0 ? `${money(payable)} still open` : 'Paid'}</p>
        <Link className="btn" to={`/jobs/${job.id}/items`} data-testid="add-or-edit-items">Add or edit items</Link>
        {pendingOrder && (
          <section className="card stack" data-testid="change-order-pending">
            <strong>Change order CO{pendingOrder.number} needs a signature</strong>
            <p>Added or removed items are waiting. The original signed amount stays payable. {lockedAdd > 0 ? `${money(lockedAdd)} stays locked until the change order is signed.` : 'The new total applies after the change order is signed.'}</p>
            <Link className="btn" to={`/jobs/${job.id}/change-order`} data-testid="sign-change-order">Get change order signature</Link>
          </section>
        )}
        {next ? (
          <button className="btn" type="button" disabled={save.pending} onClick={() => setStatus(next)} data-testid="status-next">
            {primaryLabel}
          </button>
        ) : (
          <Link className="btn" to={`/jobs/${job.id}/pay`} data-testid="status-next">{primaryLabel}</Link>
        )}
        {summary.state === 'paid' && !pendingOrder && (
          <section className="card stack" data-testid="paid-send-invoice">
            <strong>Payment received</strong>
            <p>Preview the paid invoice with the before and after photos, then press Send. Nothing is sent until you do.</p>
            <Link className="btn" to={`/jobs/${job.id}/send?kind=invoice`}>Send invoice with photos</Link>
          </section>
        )}
        {summary.balance > 0 && !signed && (
          <section className="card stack" data-testid="payment-locked">
            <strong>Payment is locked</strong>
            <p>The customer needs to sign the estimate first.</p>
            <Link className="btn" to={`/jobs/${job.id}/sign`} data-testid="get-signature-first">Get signature first</Link>
          </section>
        )}
        {summary.state === 'pending' && (
          <section className="card stack" data-testid="zelle-waiting">
            <strong>Waiting for the office to confirm the Zelle.</strong>
            <p>The job stays unpaid until the office confirms the deposit.</p>
          </section>
        )}
        {summary.balance > 0 && signed && summary.state !== 'pending' && (
          <section className="stack" data-testid="job-pay-actions">
            <button
              className="btn tap-launch"
              type="button"
              data-testid="send-pay-link"
              disabled={save.pending || dnd}
              onClick={() => {
                void save.run(() => save.post<{ detail: string }>(`/api/jobs/${job.id}/pay-link/send`, {})).then((result) => {
                  if (result) setLinkNote(result.detail)
                })
              }}
            >
              Send pay link
            </button>
            {dnd && <p className="small">Mister Brush - do not text. The customer can still pay on this phone.</p>}
            {linkNote && <p className="small" data-testid="pay-link-note">{linkNote}</p>}
            <Link className="btn" to={`/jobs/${job.id}/tap-stripe`} data-testid="job-tap">Tap to Pay</Link>
            <Link className="btn secondary" to={`/jobs/${job.id}/zelle-qr`} data-testid="show-zelle-qr">Show Zelle QR</Link>
            <Link className="btn secondary" to={`/jobs/${job.id}/zelle`} data-testid="zelle-pending-link">Customer sent Zelle</Link>
          </section>
        )}
        {next === 'on_my_way' && <p className="small muted">On my way is a status only. No text is sent.</p>}
        {dnd && <p className="small">Mister Brush - do not text</p>}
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
            {line.description ? <p className="small muted">{line.description}</p> : null}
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
      </section>

      <section className="card">
        <Link className="link-row" to={`/jobs/${job.id}/photos`}>Photos <span className="muted">{photos.length}</span></Link>
        <Link className="link-row" to={`/jobs/${job.id}/send?kind=invoice`}>Send invoice with photos</Link>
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
      <Link className="btn" to={`/jobs/${id}/send?kind=invoice`} data-testid="send-invoice-with-photos">Send invoice with photos</Link>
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
      {save.error && <p className="error">{save.error}</p>}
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
  const save = useSave()
  const [preview, setPreview] = useState<DocumentPreview | null>(null)
  const [message, setMessage] = useState('')
  const [confirm, setConfirm] = useState('')
  const [resend, setResend] = useState(false)
  const [sent, setSent] = useState('')
  const title = kind === 'estimate' ? 'Send estimate with photos' : 'Send invoice with photos'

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
      <p className="muted">The first page is the {kind}. Photo pages follow, with labels such as Flue BEFORE and Flue AFTER.</p>
      <p data-testid="document-file">{preview.fileName}</p>
      {preview.labels.map((label) => <p key={label} data-testid="photo-page-label">{label}</p>)}
      <iframe title="PDF preview" data-testid="document-preview" src={`data:application/pdf;base64,${preview.pdfBase64}`} style={{ width: '100%', height: 360, border: '1px solid #d7e0e8', background: '#fff' }} />
      <label className="field">Message
        <textarea data-testid="document-message" value={message} onChange={(event) => setMessage(event.target.value)} />
      </label>
      <p className="small muted">From (470) 470-4078 and support@expressairsolutions.com. Nothing is sent until you press Send.</p>
      {preview.dnd && (
        <p className="error" data-testid="dnd-warning">Mister Brush / do not text. Type SEND to send while on site.</p>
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
      {(save.error || sent) && <p className="error">{save.error || sent}</p>}
      <button
        className="btn"
        type="button"
        data-testid="send-document-button"
        disabled={save.pending}
        onClick={() => {
          setSent('')
          void save.run(() => save.post(`/api/jobs/${id}/document/send`, { kind, estimateId, message, confirmSend: confirm, resend })).then((result) => {
            if (result) setSent('Sent. The PDF is filed on the contact.')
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
