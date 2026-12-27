export function signedOutPath(mode: string | null | undefined): '/google-sign-in' | '/welcome' {
  return mode === 'google' ? '/google-sign-in' : '/welcome'
}

/** Where a signed-in person lands. A tech id on an owner or office login does not change this. */
export function signedInHome(role: string | null | undefined): '/today' | '/office/dispatch' | '/office' {
  if (role === 'technician') return '/today'
  if (role === 'dispatcher') return '/office/dispatch'
  return '/office'
}

/** Owner or office login that is also tied to a technician record. */
export function hasOfficeTechSwitch(session: { role?: string | null; techId?: string | null } | null | undefined): boolean {
  return Boolean(session?.techId) && (session?.role === 'owner' || session?.role === 'office')
}

/** Technician screens show only this person's jobs. */
export function seesOwnTechJobs(session: { role?: string | null; techId?: string | null } | null | undefined): boolean {
  return session?.role === 'technician' || hasOfficeTechSwitch(session)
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
