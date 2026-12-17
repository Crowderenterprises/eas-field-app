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
    now: 'The pay page accepts a test result. A number starting with 4242 succeeds and 4000 declines. The full card number is rejected and is not stored.',
    needs: 'Live charges stay off. Approving a card processor and a test key is still required before a real charge can exist. This build will not turn that on.',
  },
  {
    id: 'apple_pay',
    name: 'Apple Pay',
    mode: 'test',
    liveCharges: false,
    state: 'ready',
    now: 'Apple Pay on the pay page is a test button. It records a sample result and does not talk to Apple.',
    needs: 'A live Apple Pay button needs the card processor he approves, plus that processor’s Apple Pay setup. Not connected.',
  },
  {
    id: 'google_pay',
    name: 'Google Pay',
    mode: 'test',
    liveCharges: false,
    state: 'ready',
    now: 'Google Pay on the pay page is a test button. It records a sample result and does not talk to Google.',
    needs: 'A live Google Pay button needs the card processor he approves, plus that processor’s Google Pay setup. Not connected.',
  },
  {
    id: 'payment_link',
    name: 'Payment link',
    mode: 'test',
    liveCharges: false,
    state: 'ready',
    now: 'A link opens this app’s own /pay page. The QR on that link is real for this app. Nothing is texted or emailed.',
    needs: 'A processor-hosted payment link is not connected. Mister Brush jobs stay do-not-disturb, so those links are never marked sent.',
  },
  {
    id: 'zelle',
    name: 'Zelle',
    mode: 'test',
    liveCharges: false,
    state: 'ready',
    now: 'The screen shows the business QR, payee CROWDER AIR SOLUTIONS LLC, and tag expressairsolutions. The payment stays pending until the office confirms the deposit.',
    needs: 'No payment account to connect. The office still matches each deposit in the bank. There is no Cash App and no checks.',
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
