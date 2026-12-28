import { signedOutPath, signInReturnPath } from '../shared/signIn.ts'
import { rememberTapTestReturn } from './tapTestReturn.ts'

function savedSession() {
  try {
    const raw = localStorage.getItem('eas-demo-session-v1')
    return raw ? JSON.parse(raw) as { token?: string; role?: string; techId?: string } : null
  } catch {
    return null
  }
}

async function authMode(): Promise<string> {
  try {
    const body = await fetch('/api/auth').then((res) => res.json() as Promise<{ mode?: string }>)
    return body.mode || 'demo'
  } catch {
    return 'demo'
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  const session = savedSession()
  const token = session?.token ?? ''
  if (token && !headers.has('authorization')) headers.set('authorization', `Bearer ${token}`)
  if (session?.role && !headers.has('x-demo-role')) headers.set('x-demo-role', session.role)
  if (session?.role === 'technician' && session.techId && !headers.has('x-demo-tech')) headers.set('x-demo-tech', session.techId)
  let res: Response
  try {
    res = await fetch(path, { ...init, headers })
  } catch {
    throw new Error('Connection lost. Check your signal and try again.')
  }
  const text = await res.text()
  let body: { error?: string } = {}
  if (text) {
    try {
      body = JSON.parse(text) as { error?: string }
    } catch {
      if (!res.ok) throw new Error('The server is taking a moment to respond. Please try again.')
      throw new Error('Received an unexpected response from the server. Please try again.')
    }
  }
  if (res.status === 401 && !path.startsWith('/api/auth/login') && !path.startsWith('/api/auth')) {
    const hadSession = Boolean(savedSession())
    localStorage.removeItem('eas-demo-session-v1')
    const here = window.location.pathname
    if (hadSession && !here.startsWith('/welcome') && !here.startsWith('/google') && here !== '/account-not-setup') {
      if (signInReturnPath(here)) rememberTapTestReturn()
      window.location.assign(signedOutPath(await authMode()))
    }
  }
  if (!res.ok) throw new Error(body.error || 'Something went wrong.')
  return body as T
}

export function post<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
}

export function patch<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
}
