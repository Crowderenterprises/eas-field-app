export const STRIPE_TERMINAL_APP_STORE = 'https://apps.apple.com/us/app/stripe-terminal/id6785687390'
export const STRIPE_TERMINAL_PLAY_STORE = 'https://play.google.com/store/apps/details?id=com.stripe.standalonepos.android'
export const STRIPE_TERMINAL_ANDROID_PACKAGE = 'com.stripe.standalonepos.android'

const BLOCKED_OPEN_PROTOCOLS = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'blob:'])

export function androidTerminalIntent(playStore = STRIPE_TERMINAL_PLAY_STORE): string {
  return `intent://#Intent;package=${STRIPE_TERMINAL_ANDROID_PACKAGE};S.browser_fallback_url=${encodeURIComponent(playStore)};end`
}

export function terminalIosUrl(raw: string | undefined | null): string {
  const value = raw?.trim() ?? ''
  if (!value) return STRIPE_TERMINAL_APP_STORE
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return STRIPE_TERMINAL_APP_STORE
  }
  const protocol = parsed.protocol.toLowerCase()
  if (BLOCKED_OPEN_PROTOCOLS.has(protocol) || protocol === 'http:') return STRIPE_TERMINAL_APP_STORE
  if (protocol === 'https:') return parsed.hostname === 'apps.apple.com' ? value : STRIPE_TERMINAL_APP_STORE
  if (!/^[a-z][a-z0-9+.-]*:$/i.test(protocol)) return STRIPE_TERMINAL_APP_STORE
  return value
}

export function terminalIosUrlFromEnv(env: { STRIPE_TERMINAL_IOS_URL?: string } = typeof process === 'undefined' ? {} : process.env): string {
  return terminalIosUrl(env.STRIPE_TERMINAL_IOS_URL)
}
export const STRIPE_DASHBOARD_APP_STORE = 'https://apps.apple.com/us/app/stripe-dashboard/id978516833'
export const STRIPE_DASHBOARD_PLAY_STORE = 'https://play.google.com/store/apps/details?id=com.stripe.android.dashboard'

export type StripeTapApp = 'stripe_terminal' | 'stripe_dashboard'

export function stripeAppLinks(app: StripeTapApp) {
  if (app === 'stripe_dashboard') {
    return {
      name: 'Stripe Dashboard',
      appStore: STRIPE_DASHBOARD_APP_STORE,
      playStore: STRIPE_DASHBOARD_PLAY_STORE,
      scheme: null as string | null,
    }
  }
  return {
    name: 'Stripe Terminal',
    appStore: STRIPE_TERMINAL_APP_STORE,
    playStore: STRIPE_TERMINAL_PLAY_STORE,
    scheme: null as string | null,
  }
}
