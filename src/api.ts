function savedSession() {
  try {
    const raw = localStorage.getItem('eas-demo-session-v1')
    return raw ? JSON.parse(raw) as { token?: string; role?: string; techId?: string } : null
  } catch {
    return null
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  const session = savedSession()
  const token = session?.token ?? ''
  if (token && !headers.has('authorization')) headers.set('authorization', `Bearer ${token}`)
  if (session?.role && !headers.has('x-demo-role')) headers.set('x-demo-role', session.role)
  if (session?.role === 'technician' && session.techId && !headers.has('x-demo-tech')) headers.set('x-demo-tech', session.techId)
  const res = await fetch(path, { ...init, headers })
  const text = await res.text()
  const body = text ? (JSON.parse(text) as { error?: string }) : {}
  if (res.status === 401 && session?.token && !path.startsWith('/api/auth/login')) {
    localStorage.removeItem('eas-demo-session-v1')
    if (!window.location.pathname.startsWith('/welcome') && !window.location.pathname.startsWith('/google') && window.location.pathname !== '/account-not-setup') {
      window.location.assign('/welcome')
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
