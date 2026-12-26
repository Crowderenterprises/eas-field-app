export const STRIPE_TERMINAL_APP_STORE = 'https://apps.apple.com/us/app/stripe-terminal/id6785687390'
export const STRIPE_TERMINAL_PLAY_STORE = 'https://play.google.com/store/apps/details?id=com.stripe.standalonepos.android'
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
