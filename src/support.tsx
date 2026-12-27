import { useEffect, useState, type FormEvent } from 'react'
import { APP_VERSION } from '../shared/appVersion.ts'
import { api, post } from './api.ts'
import { recentClientErrors } from './clientErrors.ts'
import { useSession } from './session.tsx'
import { GrowTextarea } from './growText.tsx'
import { usePage } from './ui.tsx'

export function ReportProblemPage({ office = false }: { office?: boolean }) {
  usePage('Report a problem')
  const { session } = useSession()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await post('/api/problem-reports', {
        message,
        page: window.location.pathname,
        appVersion: APP_VERSION,
        clientErrors: recentClientErrors(),
      })
      setMessage('')
      setDone('Saved. The owner can see this report.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save that report.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className={office ? 'stack' : 'pad stack'} style={office ? { marginTop: 16 } : undefined} onSubmit={(event) => void submit(event)}>
      <h1>Report a problem</h1>
      <p className="muted">Tell the owner what went wrong. This saves your name, this page, the app version, and recent errors from this phone.</p>
      <p className="small muted">{session?.name} · version {APP_VERSION}</p>
      <label className="field">What happened
        <GrowTextarea data-testid="problem-message" value={message} onChange={(event) => setMessage(event.target.value)} />
      </label>
      {error && <p className="error">{error}</p>}
      {done && <p data-testid="problem-saved">{done}</p>}
      <button className="btn" type="submit" disabled={busy || !message.trim()} data-testid="problem-send">{busy ? 'Saving…' : 'Send report'}</button>
    </form>
  )
}

type ProblemRow = {
  id: string
  at: string
  message: string
  userName: string
  role: string
  page: string
  appVersion: string
  clientErrors: { at: string; message: string; page: string }[]
}

export function ProblemReportsPage() {
  usePage('Problem reports')
  const { session } = useSession()
  const [rows, setRows] = useState<ProblemRow[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (session?.role !== 'owner') return
    api<ProblemRow[]>('/api/problem-reports').then(setRows).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load problem reports.'))
  }, [session?.role])
  if (session?.role !== 'owner') return <p className="pad">Only the owner can open problem reports.</p>
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>Problem reports</h1>
      {error && <p className="error">{error}</p>}
      {rows?.length === 0 && <p>No problem reports yet.</p>}
      {(rows ?? []).map((row) => (
        <article key={row.id} className="card stack" data-testid={`problem-${row.id}`}>
          <strong>{row.userName} · {row.role}</strong>
          <p>{row.message}</p>
          <p className="muted">{row.page} · version {row.appVersion} · {row.at}</p>
          {row.clientErrors.length > 0 && <p className="small muted">{row.clientErrors.length} recent client error{row.clientErrors.length === 1 ? '' : 's'}</p>}
        </article>
      ))}
    </div>
  )
}

type ErrorRow = {
  id: string
  at: string
  source: string
  message: string
  page: string
  userName: string
  role: string
}

export function ErrorLogPage() {
  usePage('Error log')
  const { session } = useSession()
  const [rows, setRows] = useState<ErrorRow[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (session?.role !== 'owner') return
    api<ErrorRow[]>('/api/error-log').then(setRows).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load the error log.'))
  }, [session?.role])
  if (session?.role !== 'owner') return <p className="pad">Only the owner can open the error log.</p>
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>Error log</h1>
      <p className="muted">Uncaught errors from the app and the server, newest first.</p>
      {error && <p className="error">{error}</p>}
      {rows?.length === 0 && <p>No errors recorded yet.</p>}
      {(rows ?? []).map((row) => (
        <article key={row.id} className="card stack">
          <strong>{row.source} · {row.message}</strong>
          <p className="muted">{row.at}{row.page ? ` · ${row.page}` : ''}{row.userName ? ` · ${row.userName}` : ''}</p>
        </article>
      ))}
    </div>
  )
}
