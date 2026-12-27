import { signedOutPath } from '../shared/signIn.ts'

const SESSION_KEY = 'eas-demo-session-v1'
const RETURN_KEY = 'eas-after-sign-in'

export function clearAuthState() {
  try {
    localStorage.removeItem(SESSION_KEY)
  } catch {
    /* private mode */
  }
  try {
    sessionStorage.removeItem(RETURN_KEY)
  } catch {
    /* private mode */
  }
}

export async function signOut() {
  let redirect = `${signedOutPath('google')}?signedout=1`
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    const session = raw ? JSON.parse(raw) as { token?: string } : null
    const headers = new Headers()
    if (session?.token) headers.set('authorization', `Bearer ${session.token}`)
    const res = await fetch('/api/auth/logout', { method: 'POST', credentials: 'include', headers })
    const body = await res.json() as { redirect?: string }
    if (body.redirect) redirect = body.redirect
  } catch {
    try {
      const mode = await fetch('/api/auth').then((res) => res.json() as Promise<{ mode?: string }>)
      redirect = `${signedOutPath(mode.mode)}?signedout=1`
    } catch {
      redirect = '/welcome?signedout=1'
    }
  }
  clearAuthState()
  window.location.assign(redirect)
}
