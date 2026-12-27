import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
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
  const [ready, setReady] = useState(false)

  useEffect(() => {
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
      setSessionState(read())
    }
    setReady(true)
  }, [])

  const value = useMemo<SessionValue>(
    () => ({
      ready,
      session,
      setSession: (next) => {
        localStorage.setItem(KEY, JSON.stringify(next))
        setSessionState(next)
      },
    }),
    [ready, session],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSession(): SessionValue {
  const value = useContext(Ctx)
  if (!value) throw new Error('Session missing')
  return value
}
