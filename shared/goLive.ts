export const HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'

export type PaymentConnection = {
  id: 'card' | 'apple_pay' | 'google_pay' | 'payment_link' | 'zelle' | 'tap_to_pay'
  name: string
  mode: 'test'
  liveCharges: false
  state: 'ready' | 'blocked'
  now: string
  needs: string
}

export const PAYMENT_CONNECTIONS: PaymentConnection[] = [
  {
    id: 'card',
    name: 'Card',
    mode: 'test',
    liveCharges: false,
    state: 'ready',
    now: 'The customer signs, then the pay link shows the job amount, the card surcharge, and the total before a test card is recorded. A number starting with 4242 succeeds and 4000 declines. The full card number is not stored.',
    needs: 'Add STRIPE_SECRET_KEY (sk_test_) and STRIPE_PUBLISHABLE_KEY (pk_test_) when a Stripe test account is ready. Add STRIPE_WEBHOOK_SECRET for POST /api/stripe/webhook. Live keys are refused. Live charges stay off.',
  },
  {
    id: 'apple_pay',
    name: 'Apple Pay',
    mode: 'test',
    liveCharges: false,
    state: 'ready',
    now: 'Apple Pay on the customer pay link is labeled test. It records a sample result and does not talk to Apple until Stripe test Checkout is connected.',
    needs: 'The same Stripe test key, with Apple Pay turned on in that Stripe test account. Not connected in this build.',
  },
  {
    id: 'google_pay',
    name: 'Google Pay',
    mode: 'test',
    liveCharges: false,
    state: 'ready',
    now: 'Google Pay on the customer pay link is labeled test. It records a sample result and does not talk to Google until Stripe test Checkout is connected.',
    needs: 'The same Stripe test key, with Google Pay turned on in that Stripe test account. Not connected in this build.',
  },
  {
    id: 'payment_link',
    name: 'Payment link',
    mode: 'test',
    liveCharges: false,
    state: 'ready',
    now: 'A worker can copy or open a link. The customer signs first. Card, Apple Pay, and Google Pay show the surcharge before confirm. Zelle has no surcharge. Nothing is texted or emailed.',
    needs: 'Stripe test Checkout replaces the card and wallet test buttons when both test keys are set. The surcharge is its own Checkout line. Zelle stays on the page either way. Mister Brush jobs are never marked sent.',
  },
  {
    id: 'zelle',
    name: 'Zelle',
    mode: 'test',
    liveCharges: false,
    state: 'ready',
    now: 'The screen shows the business QR, payee CROWDER AIR SOLUTIONS LLC, and tag expressairsolutions. There is no card surcharge. The payment stays pending until the office confirms the deposit, and the invoice is created then.',
    needs: 'No payment account to connect. Only the office confirms each deposit in the bank. There is no Cash App and no checks.',
  },
  {
    id: 'tap_to_pay',
    name: 'Tap to Pay',
    mode: 'test',
    liveCharges: false,
    state: 'blocked',
    now: 'The phone flow is practice only. The server’s Stripe Terminal connection returns not configured and is not used.',
    needs: 'Real Tap to Pay needs a later native app and a Stripe Terminal test account he approves. This web demo cannot take a tap from a card.',
  },
]

export const HOSTING_NOTES = [
  'The free Render plan sleeps after about 15 minutes of quiet. The first tap after a nap waits on a cold start.',
  'The free service disk is wiped on deploy, restart, and spin-down. data/store.json will not survive that.',
  'Set DATABASE_URL to a Postgres database he approves so every worker shares one copy of the jobs. This app does not create a database.',
  'Leave it as one web service. Do not run two copies against the JSON file or they will overwrite each other.',
  'A small crew fits on one always-on instance. Move off the free plan when the cold start gets in the way of a workday. That is a paid change and is not turned on here.',
  'Job photos are stored inside the same document. Before a lot of photos pile up, move them to object storage. That is a later approval.',
]
