import { useEffect, useState, type FormEvent } from 'react'
import type { CrmEvent } from '../shared/types.ts'
import { api, post } from './api.ts'
import { useDataState } from './data.tsx'
import { useSession } from './session.tsx'
import { ThemeSwitch } from './theme.tsx'
import { usePage } from './ui.tsx'

type Readiness = {
  demo: boolean
  liveCharges: false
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

  if (office && session?.role !== 'owner') {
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
      <p className="muted">The sample day stays as it is. Nothing here charges a card, texts a customer, or writes to HighLevel.</p>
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
            <p>Live charges are off.</p>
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
      await post('/api/auth/accounts', { name, username, password, role, techId: role === 'owner' ? null : techId })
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
        <option value="owner">Office</option>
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
