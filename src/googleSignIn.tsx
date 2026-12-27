import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api, post } from './api.ts'
import { useSession } from './session.tsx'
import { takeTapTestReturn } from './tapTestReturn.ts'
import { Logo, usePage } from './ui.tsx'

export function GoogleSignInPage() {
  usePage('Google sign-in')
  const [mode, setMode] = useState('')
  const [missing, setMissing] = useState<string[]>([])
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    api<{ mode: string; missing: string[] }>('/api/auth').then((body) => {
      setMode(body.mode)
      setMissing(body.missing ?? [])
      setLoaded(true)
    }).catch(() => {
      setMode('demo')
      setLoaded(true)
    })
  }, [])
  const ready = loaded && mode === 'google' && missing.length === 0
  return (
    <div className="welcome">
      <div className="welcome-inner">
        <Logo />
        <h1>Google sign-in</h1>
        <p className="muted">Sign in with the Google account the office set up for you.</p>
        <button className="btn" type="button" disabled={!ready} onClick={() => { window.location.href = '/api/auth/google/start' }}>
          Continue with Google
        </button>
        {!loaded && <p className="muted">Checking Google sign-in…</p>}
        {loaded && !ready && mode !== 'google' && <p>Google sign-in is off. The sample demo still uses the identity switch.</p>}
        {loaded && mode === 'google' && missing.length > 0 && <p>Google sign-in still needs {missing.join(', ')}.</p>}
        {loaded && mode !== 'google' && <a className="btn secondary" href="/welcome">Back to the sample demo</a>}
      </div>
    </div>
  )
}

export function AccountNotSetupPage() {
  usePage('Account not set up')
  const [params] = useSearchParams()
  const email = (params.get('email') ?? '').trim()
  return (
    <div className="welcome">
      <div className="welcome-inner stack">
        <Logo />
        <h1>Your account isn't set up yet — ask the office</h1>
        {email ? <p data-testid="refused-email"><strong>{email}</strong></p> : null}
        <p className="muted">{email ? `${email} isn't on the allowed list.` : "That Google account isn't on the allowed list."} Ask the office to add it, then sign in again.</p>
        <a className="btn" href="/api/auth/google/start" data-testid="use-different-google">Use a different Google account</a>
      </div>
    </div>
  )
}

export function GoogleNamePage() {
  usePage('Your name')
  const { session, setSession } = useSession()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    try {
      const saved = await post<{ name: string }>('/api/auth/name', { name })
      if (session) setSession({ ...session, name: saved.name })
      navigate(takeTapTestReturn() ?? '/week')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save that name.')
    }
  }
  return (
    <form className="welcome" onSubmit={(event) => void submit(event)}>
      <div className="welcome-inner stack">
        <h1>Enter your full name</h1>
        <p className="muted">A technician enters a full name the first time they sign in. Jobs, payments, photos, and invoices keep that name.</p>
        <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Full name" />
        {error && <p className="error">{error}</p>}
        <button className="btn" type="submit">Save name</button>
      </div>
    </form>
  )
}
