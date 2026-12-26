import { HOSTING_NOTES, PAYMENT_CONNECTIONS } from '../shared/goLive.ts'
import { authPlan } from './access.ts'
import { stripePlan } from './stripeCheckout.ts'
import { calendarPlan } from './adapters.ts'
import { locationId } from './crm.ts'
import { sampleDataOn } from './sampleData.ts'

export function readiness(env: NodeJS.ProcessEnv = process.env) {
  const auth = authPlan(env)
  const database = Boolean(env.DATABASE_URL)
  const tokenSet = Boolean(env.HIGHLEVEL_TOKEN)
  const sendArmed = tokenSet && env.HIGHLEVEL_SEND === '1'
  const calendar = calendarPlan(env)
  return {
    demo: auth.mode === 'demo',
    liveCharges: stripePlan(env).liveCharges,
    auth: {
      mode: auth.mode,
      accountsReady: auth.ready,
      storesPasswords: auth.storesPasswords,
      missing: auth.mode === 'demo' ? ['AUTH_MODE=local', 'LOCAL_ADMIN_USERNAME', 'LOCAL_ADMIN_PASSWORD'] : auth.missing,
      note: auth.mode === 'local'
        ? 'Workers sign in with a username and password kept in this app. The password is stored only as a hash. A technician sees only their jobs. The office sees every job.'
        : auth.mode === 'accounts'
          ? 'Company login is on. This app does not keep those passwords.'
          : auth.mode === 'google'
            ? 'Google sign-in is on. Only a Google account the office has added can sign in. Local usernames stay available by switching back to AUTH_MODE=local.'
            : 'The welcome screen is still the sample switch. Usernames can be turned on later inside this app. No outside login service is required, and no passwords are saved in the demo.',
    },
    storage: {
      active: database ? 'postgres' as const : (!sampleDataOn(env) ? 'memory' as const : 'file' as const),
      durableReady: database || Boolean(env.HIGHLEVEL_TOKEN && env.HIGHLEVEL_LOCATION_ID),
      note: database
        ? 'DATABASE_URL is optional. The app can keep one document in Postgres.'
        : !sampleDataOn(env)
          ? 'Pilot mode keeps jobs in memory and rebuilds them from HighLevel and Stripe. A free Render restart does not need a database.'
          : 'Sample jobs are in data/store.json. A free Render service can wipe that file. The live pilot does not require DATABASE_URL.',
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
    calendar: {
      mode: calendar.mode,
      send: false as const,
      missing: calendar.missing,
      note: 'Booked jobs are logged as calendar dry-runs. Google is not called. Live calendar writes stay off until he approves them.',
    },
    hosting: HOSTING_NOTES,
  }
}
