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
    now: 'The customer signs, then chooses credit, debit, or prepaid. The credit-card fee is shown before confirm. Debit and prepaid have no fee. A number starting with 4242 succeeds and 4000 declines. The full card number is not stored.',
    needs: 'Add STRIPE_SECRET_KEY (sk_test_) and STRIPE_PUBLISHABLE_KEY (pk_test_) when a Stripe test account is ready. Add STRIPE_WEBHOOK_SECRET for POST /api/stripe/webhook. Live keys are refused. Live charges stay off.',
  },
  {
    id: 'apple_pay',
    name: 'Apple Pay',
    mode: 'test',
    liveCharges: false,
    state: 'ready',
    now: 'Apple Pay on the customer pay link is labeled test. The fee applies only when the wallet card is credit. It does not talk to Apple until Stripe test Checkout is connected.',
    needs: 'The same Stripe test key, with Apple Pay turned on in that Stripe test account. Not connected in this build.',
  },
  {
    id: 'google_pay',
    name: 'Google Pay',
    mode: 'test',
    liveCharges: false,
    state: 'ready',
    now: 'Google Pay on the customer pay link is labeled test. The fee applies only when the wallet card is credit. It does not talk to Google until Stripe test Checkout is connected.',
    needs: 'The same Stripe test key, with Google Pay turned on in that Stripe test account. Not connected in this build.',
  },
  {
    id: 'payment_link',
    name: 'Payment link',
    mode: 'test',
    liveCharges: false,
    state: 'ready',
    now: 'A worker can copy or open a link. The customer signs first. The page says pay over time with Affirm or Klarna. The credit-card fee is shown before confirm. Zelle has no surcharge. Nothing is texted or emailed.',
    needs: 'With Stripe test keys, the Payment Element offers card, Apple Pay, Google Pay, Affirm, Klarna, and Amazon Pay in that order. Each payment is one-time. The card is not saved, and Stripe Link is off. ACH, crypto, and Cash App Pay are not offered. The fee is added only for a credit card, after the card type is known. Zelle stays on the page. Mister Brush jobs are never marked sent.',
  },
  {
    id: 'zelle',
    name: 'Zelle',
    mode: 'test',
    liveCharges: false,
    state: 'ready',
    now: 'The screen shows the business QR, payee CROWDER AIR SOLUTIONS LLC, and tag expressairsolutions. There is no card surcharge. The payment stays pending until the office confirms the deposit, and the invoice is created then.',
    needs: 'No payment account to connect. Only the office confirms each deposit in the bank. Checks are not accepted.',
  },
  {
    id: 'tap_to_pay',
    name: 'Tap to Pay',
    mode: 'test',
    liveCharges: false,
    state: 'blocked',
    now: 'The job pay screen shows Tap to Pay (Stripe app). The tech enters the amount and the EAS job reference in the Stripe Dashboard app. A webhook match marks the job paid. The old practice tap is still on the phone.',
    needs: 'The same Stripe test account, with Tap to Pay turned on in the Stripe Dashboard mobile app. No separate Express Air app is published. Live charges stay off until he approves them.',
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
