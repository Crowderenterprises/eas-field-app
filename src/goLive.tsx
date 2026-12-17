import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { CrmEvent } from '../shared/types.ts'
import { api } from './api.ts'
import { useDataState } from './data.tsx'
import { ThemeSwitch } from './theme.tsx'
import { usePage } from './ui.tsx'

type Readiness = {
  demo: boolean
  liveCharges: false
  auth: { mode: string; accountsReady: boolean; storesPasswords: false; missing: string[]; note: string }
  storage: { active: string; durableReady: boolean; note: string }
  payments: { id: string; name: string; state: string; now: string; needs: string }[]
  crm: { locationId: string; connected: boolean; sends: boolean; tokenSet: boolean; reason: string; note: string }
  hosting: string[]
}

export function GoLivePage({ office = false }: { office?: boolean }) {
  usePage(office ? 'Go-live' : 'Sign-in')
  const { data } = useDataState()
  const [ready, setReady] = useState<Readiness | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<Readiness>('/api/readiness').then(setReady).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Could not load the checklist.')
    })
  }, [])

  const queue = (data?.crmOutbox ?? []) as CrmEvent[]
  const recent = [...queue].reverse().slice(0, 12)

  return (
    <div className={office ? 'stack' : 'pad stack'} style={office ? { marginTop: 12 } : undefined}>
      <div className="between">
        <h1>Ready for later</h1>
        <ThemeSwitch />
      </div>
      <p className="muted">The sample day stays as it is. Nothing here charges a card, texts a customer, or writes to HighLevel.</p>
      {error && <p className="error">{error}</p>}
      {ready && (
        <>
          <section className="card stack">
            <h2>Sign-in</h2>
            <p>{ready.auth.note}</p>
            <p><strong>{ready.auth.mode === 'demo' ? 'Demo switch is on.' : 'Accounts mode is on.'}</strong> Passwords are not stored.</p>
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
      {!office && <Link className="btn secondary" to="/welcome">Back to the sample</Link>}
    </div>
  )
}
