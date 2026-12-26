import { useEffect, useState } from 'react'
import { TAP_TEST_OPTIONS, type TapTestOption } from '../shared/tapTest.ts'
import { api, post } from './api.ts'
import { useSession } from './session.tsx'
import { usePage } from './ui.tsx'

type TapRecord = {
  optionId: string
  label: string
  href: string
  at: string
  actor: string
}

const RETURN_KEY = 'eas-after-sign-in'

export function rememberTapTestReturn() {
  try {
    sessionStorage.setItem(RETURN_KEY, '/tap-test')
  } catch {
    /* private mode */
  }
}

export function takeTapTestReturn(): string | null {
  try {
    const next = sessionStorage.getItem(RETURN_KEY)
    if (next === '/tap-test') {
      sessionStorage.removeItem(RETURN_KEY)
      return next
    }
  } catch {
    /* private mode */
  }
  return null
}

export function TapTestPage() {
  usePage('Tap test')
  const { session } = useSession()
  const [records, setRecords] = useState<TapRecord[]>([])
  const [last, setLast] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState('')

  useEffect(() => {
    api<{ records: TapRecord[] }>('/api/tap-test')
      .then((body) => setRecords(body.records ?? []))
      .catch((err: Error) => setError(err.message))
  }, [])

  async function openOption(option: TapTestOption) {
    setPending(option.id)
    setError('')
    try {
      const saved = await post<{ record: TapRecord; records: TapRecord[] }>('/api/tap-test', { optionId: option.id, actor: session?.name ?? '' })
      setRecords(saved.records ?? [])
      setLast(`${saved.record.label} recorded.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record that tap.')
    } finally {
      setPending('')
    }
    window.location.href = option.href
  }

  return (
    <div className="pad stack" data-testid="tap-test">
      <h1>Open Stripe Terminal</h1>
      <p>This page does not charge a card. Tap one option on the iPhone. If Stripe Terminal opens, come back and note the option name.</p>
      <p className="muted">Signed in as {session?.name ?? 'the demo'}.</p>
      {TAP_TEST_OPTIONS.map((option) => (
        <div key={option.id} className="stack">
          <button
            className="btn tap-launch"
            type="button"
            data-testid={`tap-test-${option.id}`}
            disabled={pending === option.id}
            onClick={() => void openOption(option)}
          >
            {option.label}
          </button>
          <p className="small muted" style={{ textTransform: 'none', overflowWrap: 'anywhere' }}>{option.href}</p>
        </div>
      ))}
      {last && <p data-testid="tap-test-last">{last}</p>}
      {error && <p className="error">{error}</p>}
      <section className="card stack" data-testid="tap-test-log">
        <strong>Taps recorded</strong>
        {records.length === 0 && <p className="muted">No taps yet.</p>}
        {records.slice().reverse().map((record) => (
          <p key={`${record.at}-${record.optionId}`} className="small">
            {record.label} · {record.actor} · {record.at}
          </p>
        ))}
      </section>
    </div>
  )
}
