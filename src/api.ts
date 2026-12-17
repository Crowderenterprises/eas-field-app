function savedToken() {
  try {
    const raw = localStorage.getItem('eas-demo-session-v1')
    const parsed = raw ? JSON.parse(raw) as { token?: string } : null
    return parsed?.token ?? ''
  } catch {
    return ''
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  const token = savedToken()
  if (token && !headers.has('authorization')) headers.set('authorization', `Bearer ${token}`)
  const res = await fetch(path, { ...init, headers })
  const text = await res.text()
  const body = text ? (JSON.parse(text) as { error?: string }) : {}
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
