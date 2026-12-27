export function signedOutPath(mode: string | null | undefined): '/google-sign-in' | '/welcome' {
  return mode === 'google' ? '/google-sign-in' : '/welcome'
}

export function sessionUsable(session: { token?: string } | null | undefined, mode: string | null | undefined): boolean {
  if (!session) return false
  if (mode === 'google' || mode === 'local' || mode === 'accounts') return Boolean(session.token)
  return true
}

export function signInRequiredMessage(message: string | null | undefined): boolean {
  return /sign in is required/i.test(message ?? '')
}

export function signInReturnPath(pathname: string): boolean {
  return pathname === '/tap-test'
}
