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
