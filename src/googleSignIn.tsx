import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, post } from './api.ts'
import { useSession } from './session.tsx'
import { takeTapTestReturn } from './tapTest.tsx'
import { Logo, usePage } from './ui.tsx'

export function GoogleSignInPage() {
  usePage('Google sign-in')
  const [mode, setMode] = useState('demo')
  const [missing, setMissing] = useState<string[]>([])
  useEffect(() => {
    api<{ mode: string; missing: string[] }>('/api/auth').then((body) => {
      setMode(body.mode)
      setMissing(body.missing ?? [])
    }).catch(() => setMode('demo'))
  }, [])
  const ready = mode === 'google' && missing.length === 0
  return (
    <div className="welcome">
      <div className="welcome-inner">
        <Logo />
        <h1>Google sign-in</h1>
        <p className="muted">The sample demo is still the default. This screen does not contact Google until sign-in is turned on.</p>
        <button className="btn" type="button" disabled={!ready} onClick={() => { window.location.href = '/api/auth/google/start' }}>
          Continue with Google
        </button>
        {!ready && <p>Google sign-in is off. The office still uses the sample switch.</p>}
        {ready && <p>Only a Google account the office has added can sign in. The office assigns owner, office, or technician.</p>}
        <a className="btn secondary" href="/welcome">Back to the sample demo</a>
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
      navigate(takeTapTestReturn() ?? '/today')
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
