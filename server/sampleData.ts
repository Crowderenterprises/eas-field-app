export function sampleDataOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.SAMPLE_DATA ?? 'on').trim().toLowerCase() !== 'off'
}

export function googleCredsSet(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim())
}

export function signInNotConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return !sampleDataOn(env) && (env.AUTH_MODE ?? '').trim().toLowerCase() !== 'google' && !googleCredsSet(env)
}

export const OWNER_TECH_ID = 'tech_crowder'

export type TapApp = 'stripe_terminal' | 'stripe_dashboard' | 'payment_for_stripe'

export function tapAppFromEnv(env: NodeJS.ProcessEnv = process.env): TapApp {
  const value = (env.TAP_APP ?? '').trim()
  if (value === 'stripe_dashboard' || value === 'payment_for_stripe' || value === 'stripe_terminal') return value
  return 'stripe_terminal'
}
