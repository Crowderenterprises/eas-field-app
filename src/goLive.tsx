import { useEffect, useState, type FormEvent } from 'react'
import type { CrmEvent } from '../shared/types.ts'
import { api, post } from './api.ts'
import { useDataState } from './data.tsx'
import { useSession } from './session.tsx'
import { ThemeSwitch } from './theme.tsx'
import { usePage } from './ui.tsx'
import { GoogleAllow } from './admin.tsx'

type Readiness = {
  demo: boolean
  liveCharges: boolean
  auth: { mode: string; accountsReady: boolean; storesPasswords: boolean; missing: string[]; note: string }
  storage: { active: string; durableReady: boolean; note: string }
  payments: { id: string; name: string; state: string; now: string; needs: string }[]
  crm: { locationId: string; connected: boolean; sends: boolean; tokenSet: boolean; reason: string; note: string }
  hosting: string[]
}

export function GoLivePage({ office = false }: { office?: boolean }) {
  usePage('Setup')
  const { session } = useSession()
  const { data } = useDataState()
  const [ready, setReady] = useState<Readiness | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<Readiness>('/api/readiness').then(setReady).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Could not load the checklist.')
    })
  }, [])

  if (office && session?.role === 'technician') {
    return <p className="pad">The office looks after setup.</p>
  }

  const queue = (data?.crmOutbox ?? []) as CrmEvent[]
  const recent = [...queue].reverse().slice(0, 12)

  return (
    <div className={office ? 'stack' : 'pad stack'} style={office ? { marginTop: 12 } : undefined}>
      <div className="between">
        <h1>Setup</h1>
        <ThemeSwitch />
      </div>
      <p className="muted">{data?.sampleData === false
        ? (ready?.crm.sends || ready?.liveCharges
          ? `Live pilot. ${ready?.liveCharges ? 'Real card charges are on.' : 'Card charges stay in test mode.'} ${ready?.crm.sends ? 'Customer texts and HighLevel writes are on.' : 'Customer texts stay off until HIGHLEVEL_SEND=1.'}`
          : 'Live jobs. Nothing is texted until HIGHLEVEL_SEND=1, and live card charges stay off until LIVE_PAYMENTS=1.')
        : 'The sample day stays as it is. Nothing here charges a card, texts a customer, or writes to HighLevel.'}</p>
      {error && <p className="error">{error}</p>}
      {ready && (
        <>
          <section className="card stack">
            <h2>Logins</h2>
            <p>{ready.auth.note}</p>
            <p><strong>{ready.auth.mode === 'local' ? 'Usernames are on.' : ready.auth.mode === 'accounts' ? 'Company login is on.' : 'The sample switch is on.'}</strong></p>
            {ready.auth.missing.length > 0 && (
              <p className="small">Still needed: {ready.auth.missing.join(', ')}.</p>
            )}
          </section>
          <section className="card stack">
            <h2>Durable storage</h2>
            <p>{ready.storage.note}</p>
            <ul className="plain">
              {ready.hosting.map((line) => <li key={line}>{line}</li>)}
            </ul>
          </section>
          <section className="card stack">
            <h2>Payments</h2>
            <p>{ready.liveCharges ? 'Live charges are on.' : 'Live charges are off.'}</p>
            {ready.payments.map((item) => (
              <p key={item.id}><strong>{item.name} · {item.state === 'ready' ? 'Ready in test mode' : 'Blocked'}.</strong> {item.now} {item.needs}</p>
            ))}
          </section>
          <section className="card stack" data-testid="go-live-crm">
            <h2>CRM</h2>
            <p>HighLevel location {ready.crm.locationId}. Status: {ready.crm.reason === 'not_configured' ? 'not connected' : ready.crm.reason}.</p>
            <p>{ready.crm.note}</p>
          </section>
        </>
      )}
      {office && ready?.auth.mode === 'local' && data && <AddLogin techs={data.techs.map((tech) => ({ id: tech.id, name: tech.name }))} />}
      {office && (
        <section className="card stack">
          <h2>Office queue</h2>
          <p className="muted">This fills in by itself when a job is finished, a payment is recorded, a note is added, or an estimate is signed.</p>
          {recent.length === 0 && <p>Nothing is queued yet.</p>}
          {recent.map((event) => (
            <p key={event.id}>
              <strong>{event.summary}</strong>
              <span className="muted"> {event.status === 'sent' ? 'Sent to HighLevel.' : 'Not sent.'} {event.customerContact === 'suppressed' ? 'Mister Brush · no customer message.' : 'No customer text or email.'}</span>
            </p>
          ))}
        </section>
      )}
    </div>
  )
}

function AddLogin({ techs }: { techs: { id: string; name: string }[] }) {
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState('technician')
  const [techId, setTechId] = useState(techs[0]?.id ?? '')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    setMessage('')
    setError('')
    try {
      await post('/api/auth/accounts', { name, username, password, role, techId: role === 'technician' ? techId : null })
      setMessage(`${name} can sign in.`)
      setName('')
      setUsername('')
      setPassword('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add that login.')
    }
  }

  return (
    <form className="card stack" onSubmit={(event) => void submit(event)}>
      <h2>Add a login</h2>
      <p className="muted">A technician sees only their jobs. Office sees every job.</p>
      <input placeholder="Name" value={name} onChange={(event) => setName(event.target.value)} />
      <input placeholder="Username" autoComplete="off" value={username} onChange={(event) => setUsername(event.target.value)} />
      <input type="password" placeholder="Password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
      <select value={role} onChange={(event) => setRole(event.target.value)}>
        <option value="technician">Technician</option>
        <option value="dispatcher">Dispatcher</option>
        <option value="office">Office</option>
        <option value="owner">Owner</option>
      </select>
      {role === 'technician' && (
        <select value={techId} onChange={(event) => setTechId(event.target.value)}>
          {techs.map((tech) => <option key={tech.id} value={tech.id}>{tech.name}</option>)}
        </select>
      )}
      {message && <p>{message}</p>}
      {error && <p className="error">{error}</p>}
      <button className="btn" type="submit">Save login</button>
    </form>
  )
}

type CrmRow = {
  id: string
  summary: string
  customerContact: string
  contact: { name: string; phone: string; email: string }
  note: string
  tags: string[]
  invoice: null | { jobId: string; lines: { name: string; price: number }[]; photos: { label: string; kind: string; fileName?: string; byteLength?: number }[] }
  wouldMessageCustomer: false
  wouldSend: false
}

type HighLevelPreview = {
  kind: string
  localId: string
  method: string
  url: string
  body: Record<string, unknown>
  wouldSend: false
  wouldMessageCustomer: false
}

export function CrmDryRunPage() {
  usePage('CRM dry-run')
  const { session } = useSession()
  const [rows, setRows] = useState<CrmRow[] | null>(null)
  const [plan, setPlan] = useState<HighLevelPreview[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    Promise.all([
      api<CrmRow[]>('/api/crm/dry-run'),
      api<HighLevelPreview[]>('/api/highlevel/dry-run'),
    ]).then(([crmRows, writes]) => {
      setRows(crmRows)
      setPlan(writes)
    }).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load the dry-run.'))
  }, [])
  if (session?.role === 'technician') return <p className="pad">The office reviews the CRM dry-run.</p>
  const media = plan?.filter((write) => write.kind === 'media') ?? []
  const stages = plan?.filter((write) => write.kind === 'opportunity') ?? []
  const appointments = plan?.filter((write) => write.kind === 'appointment') ?? []
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>CRM dry-run</h1>
      <p className="muted">This is what would be written to HighLevel. Nothing is sent. Mister Brush customers stay do-not-disturb and are never messaged.</p>
      {error && <p className="error">{error}</p>}
      <article className="card stack" data-testid="crm-photo-uploads">
        <strong>Photo files that would be uploaded</strong>
        {media.length === 0 && <p>No job photos are waiting to upload.</p>}
        {media.map((write) => (
          <p key={write.localId}>
            {String(write.body.name ?? write.localId)} · {String(write.body.contentType ?? 'image')} · {String(write.body.byteLength ?? 0)} bytes · {String(write.body.label ?? '')}
          </p>
        ))}
      </article>
      <article className="card stack" data-testid="crm-stage-moves">
        <strong>Pipeline stage moves</strong>
        {stages.map((write) => (
          <p key={write.localId}>{write.localId}: {String(write.body.pipelineStage ?? '')}</p>
        ))}
      </article>
      <article className="card stack" data-testid="crm-calendars">
        <strong>Calendars</strong>
        {appointments.map((write) => (
          <p key={write.localId}>{write.localId}: {String(write.body.calendarName ?? write.body.calendarId ?? '')}</p>
        ))}
      </article>
      {rows?.length === 0 && <p>Nothing is queued yet. Finish a job or record a payment and the row shows up here.</p>}
      {rows?.map((row) => (
        <article key={row.id} className="card stack" data-testid="crm-dry-run-row">
          <strong>{row.summary}</strong>
          <p>Would send: no. Would message the customer: no.</p>
          <p>Contact: {row.customerContact === 'suppressed' ? 'held. Mister Brush, do not disturb.' : `${row.contact.name || 'No name'} · ${row.contact.phone || 'no phone'} · ${row.contact.email || 'no email'}`}</p>
          <p className="keep-lines">Note: {row.note}</p>
          <p>Tags: {row.tags.join(', ')}</p>
          {row.invoice && (
            <div>
              <p>Invoice for {row.invoice.jobId}</p>
              {row.invoice.lines.map((line) => <p key={line.name}>{line.name} · ${line.price.toFixed(2)}</p>)}
              <p>Photo files that would be uploaded: {row.invoice.photos.length === 0 ? 'none' : row.invoice.photos.map((photo) => `${photo.fileName ?? photo.label}${photo.byteLength ? ` (${photo.byteLength} bytes)` : ''}`).join(', ')}</p>
            </div>
          )}
        </article>
      ))}
    </div>
  )
}

type CalendarRow = { id: string; title: string; date: string; start: string; end: string; action: string; mode: string }

export function CalendarDryRunPage() {
  usePage('Calendar dry-run')
  const { session } = useSession()
  const [rows, setRows] = useState<CalendarRow[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api<CalendarRow[]>('/api/calendar/dry-run').then(setRows).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load the calendar dry-run.'))
  }, [])
  if (session?.role === 'technician') return <p className="pad">The office reviews the calendar dry-run.</p>
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>Calendar dry-run</h1>
      <p className="muted">A booked job would create or update an event on the business calendar. Google is not called. Nothing is written.</p>
      {error && <p className="error">{error}</p>}
      {rows?.length === 0 && <p>No calendar dry-runs yet. Add or edit a job and the event shows up here.</p>}
      {[...(rows ?? [])].reverse().map((row) => (
        <article key={row.id} className="card stack">
          <strong>{row.title}</strong>
          <p>{row.action === 'create' ? 'Would create' : 'Would update'} {row.date} {row.start}–{row.end}. Dry-run. Not sent.</p>
        </article>
      ))}
    </div>
  )
}

type LoginRow = { id: string; username: string; name: string; role: string; active: boolean }

export function UsersPage() {
  usePage('Logins')
  const { session } = useSession()
  const { data } = useDataState()
  const [rows, setRows] = useState<LoginRow[] | null>(null)
  const [error, setError] = useState('')
  const [authMode, setAuthMode] = useState('')
  async function load() {
    const list = await api<LoginRow[]>('/api/auth/accounts')
    setRows(list)
  }
  useEffect(() => {
    api<{ mode: string }>('/api/auth').then((body) => {
      setAuthMode(body.mode)
      if (body.mode === 'local') return load()
      setRows([])
      return undefined
    }).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load logins.'))
  }, [])
  if (session?.role === 'technician') return <p className="pad">The office manages logins.</p>
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>{session?.role === 'owner' ? 'Users' : 'Logins'}</h1>
      {session?.role === 'owner' && data && <GoogleAllow techs={data.techs} />}
      {session?.role !== 'owner' && <p className="muted">Sign-in is Google. The owner adds and removes allowed users in Settings. The sample switch stays on while sample data is on and AUTH_MODE is not google.</p>}
      {error && <p className="error">{error}</p>}
      {authMode !== 'local' && authMode !== 'google' && <p>Google sign-in is off. The sample day does not use passwords.</p>}
      {authMode === 'google' && session?.role !== 'owner' && <p>Open Settings to add or remove a Google account.</p>}
      {rows?.map((row) => (
        <article key={row.id} className="card between">
          <span><strong>{row.name}</strong> · {row.username} · {row.role}{row.active ? '' : ' · disabled'}</span>
          {row.active && (
            <button className="btn secondary" type="button" onClick={() => {
              void post(`/api/auth/accounts/${row.id}/disable`).then(() => load()).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not disable that login.'))
            }}>Disable</button>
          )}
        </article>
      ))}
      {authMode === 'local' && data && <AddLogin techs={data.techs.map((tech) => ({ id: tech.id, name: tech.name }))} />}
    </div>
  )
}

type AuditRow = { id: string; at: string; actor: string; role: string; action: string; detail: string }

export function AuditPage() {
  usePage('Audit log')
  const { session } = useSession()
  const [rows, setRows] = useState<AuditRow[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (session?.role !== 'owner') return
    api<AuditRow[]>('/api/audit').then(setRows).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load the audit log.'))
  }, [session?.role])
  if (session?.role !== 'owner') return <p className="pad">Only the owner can open the audit log.</p>
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>Audit log</h1>
      <p className="muted">Payments, price changes, Zelle confirmations, login changes, and refused Google sign-ins.</p>
      {error && <p className="error">{error}</p>}
      {rows?.length === 0 && <p>Nothing recorded yet.</p>}
      {[...(rows ?? [])].reverse().map((row) => (
        <article key={row.id} className="card stack">
          <strong>{String(row.action ?? (row as { kind?: string }).kind ?? 'change').replaceAll('_', ' ')}</strong>
          <p>{row.detail}</p>
          <p className="muted">{row.actor} · {row.role} · {row.at}</p>
        </article>
      ))}
    </div>
  )
}

export function ExportPage() {
  usePage('Export')
  const { session } = useSession()
  const [error, setError] = useState('')
  if (session?.role !== 'owner') return <p className="pad">Only the owner can export jobs, invoices, and payments.</p>
  async function download(kind: string) {
    setError('')
    try {
      const raw = localStorage.getItem('eas-demo-session-v1')
      const sessionSaved = raw ? JSON.parse(raw) as { token?: string; role?: string; techId?: string } : null
      const headers = new Headers()
      if (sessionSaved?.token) headers.set('authorization', `Bearer ${sessionSaved.token}`)
      if (sessionSaved?.role) headers.set('x-demo-role', sessionSaved.role)
      if (sessionSaved?.role === 'technician' && sessionSaved.techId) headers.set('x-demo-tech', sessionSaved.techId)
      const res = await fetch(`/api/export/${kind}`, { headers })
      if (!res.ok) throw new Error('Could not export that file.')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `${kind}.csv`
      link.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not export that file.')
    }
  }
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>Export</h1>
      <p className="muted">Downloads the sample jobs, invoices, and payments as CSV. Nothing is emailed.</p>
      {error && <p className="error">{error}</p>}
      <button className="btn" type="button" onClick={() => void download('jobs')}>Jobs CSV</button>
      <button className="btn secondary" type="button" onClick={() => void download('invoices')}>Invoices CSV</button>
      <button className="btn secondary" type="button" onClick={() => void download('payments')}>Payments CSV</button>
    </div>
  )
}
