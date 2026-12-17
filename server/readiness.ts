import { HOSTING_NOTES, PAYMENT_CONNECTIONS } from '../shared/goLive.ts'
import { authPlan } from './access.ts'
import { locationId } from './crm.ts'

export function readiness(env: NodeJS.ProcessEnv = process.env) {
  const auth = authPlan(env)
  const database = Boolean(env.DATABASE_URL)
  const tokenSet = Boolean(env.HIGHLEVEL_TOKEN)
  const sendArmed = tokenSet && env.HIGHLEVEL_SEND === '1'
  return {
    demo: auth.mode === 'demo',
    liveCharges: false as const,
    auth: {
      mode: auth.mode,
      accountsReady: auth.ready,
      storesPasswords: false as const,
      missing: auth.mode === 'accounts' ? auth.missing : ['AUTH_MODE=accounts', ...auth.missing],
      note: 'The welcome screen stays a sample switch until AUTH_MODE=accounts. This app does not store passwords. Each worker needs an account at an identity provider you approve. The token must include role (owner or technician) and, for a technician, techId.',
    },
    storage: {
      active: database ? 'postgres' as const : 'file' as const,
      durableReady: database,
      note: database
        ? 'DATABASE_URL is set. The app keeps one document in Postgres.'
        : 'Sample jobs are in data/store.json. A free Render service can wipe that file. Set DATABASE_URL when a Postgres database is approved. This build does not create one.',
    },
    payments: PAYMENT_CONNECTIONS,
    crm: {
      locationId: locationId(env),
      connected: false as const,
      sends: sendArmed,
      tokenSet,
      reason: sendArmed ? 'armed' as const : 'not_configured' as const,
      note: tokenSet
        ? 'A HighLevel token is present. Nothing is sent unless HIGHLEVEL_SEND=1, and this build still does not message customers.'
        : 'Completed jobs, payments, notes, and signed estimates are queued in the app. HighLevel is not called until you add HIGHLEVEL_TOKEN and set HIGHLEVEL_SEND=1.',
    },
    hosting: HOSTING_NOTES,
  }
}
