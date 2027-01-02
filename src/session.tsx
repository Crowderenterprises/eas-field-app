import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { sessionUsable } from '../shared/signIn.ts'
import { clearAuthState } from './signOut.ts'
import type { Role } from '../shared/types.ts'

export type Session = {
  role: Role
  techId: string
  name: string
  token?: string
}

const KEY = 'eas-demo-session-v1'

type SessionValue = {
  ready: boolean
  session: Session | null
  authMode: string
  setSession: (session: Session) => void
}

const Ctx = createContext<SessionValue | null>(null)

function read(): Session | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as Session) : null
  } catch {
    return null
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSessionState] = useState<Session | null>(null)
  const [authMode, setAuthMode] = useState('demo')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    void fetch('/api/auth').then((res) => res.json() as Promise<{ mode?: string }>).catch(() => ({ mode: 'demo' })).then((body) => {
      if (cancelled) return
      const mode = body.mode || 'demo'
      setAuthMode(mode)
      const params = new URLSearchParams(window.location.search)
      if (params.get('signedout') === '1') {
        clearAuthState()
        params.delete('signedout')
        const query = params.toString()
        window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`)
      }
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
      const token = hash.get('token')
      const role = hash.get('role')
      if (token && (role === 'owner' || role === 'office' || role === 'dispatcher' || role === 'technician')) {
        const next = { role, techId: hash.get('techId') ?? '', name: hash.get('name') ?? '', token } as Session
        localStorage.setItem(KEY, JSON.stringify(next))
        setSessionState(next)
        let back = ''
        try {
          if (sessionStorage.getItem('eas-after-sign-in') === '/tap-test') {
            sessionStorage.removeItem('eas-after-sign-in')
            back = '/tap-test'
          }
        } catch {
          back = ''
        }
        if (back) window.location.replace(back)
        else window.history.replaceState(null, '', window.location.pathname)
      } else {
        const saved = read()
        if (saved && !sessionUsable(saved, mode)) {
          localStorage.removeItem(KEY)
          setSessionState(null)
        } else {
          setSessionState(saved)
        }
      }
      setReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const value = useMemo<SessionValue>(
    () => ({
      ready,
      session,
      authMode,
      setSession: (next) => {
        localStorage.setItem(KEY, JSON.stringify(next))
        setSessionState(next)
      },
    }),
    [ready, session, authMode],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSession(): SessionValue {
  const value = useContext(Ctx)
  if (!value) throw new Error('Session missing')
  return value
}
