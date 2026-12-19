# Before this app goes live

The sample demo stays the default. Nothing in this build charges a card, texts or emails a customer, writes to HighLevel, or creates a paid account. The live demo site is unchanged by this branch.

Mr. Crowder has to approve each item below before that connection can leave test mode.

## Sign-in

The welcome list is a sample switch. It is not a lock. No passwords are saved in this repo or in the sample data.

Workers and the office can have usernames inside this app. A paid login service is not required. Leave this off until he is ready. The sample switch keeps working until then.

When he wants usernames:

1. Set `AUTH_MODE=local` on the server.
2. Set `LOCAL_ADMIN_USERNAME` to the office username.
3. Set `LOCAL_ADMIN_PASSWORD` on the server only. Do not put it in the repo, a screenshot, or a chat.
4. Open the app, sign in as that office user, and add each worker from Settings → Setup checklist. A technician login is tied to that person’s jobs. Office sees every job.

Passwords are stored only as a hash. A technician’s requests only include that person’s jobs. Office settings, payouts, and Zelle confirmation stay with the office.

An outside login service is optional. If he already has one and prefers it, set `AUTH_MODE=accounts` plus `AUTH_ISSUER`, `AUTH_AUDIENCE`, and `AUTH_JWKS_URL`. The token needs `role` (`owner` or `technician`) and, for a technician, `techId`.

## Durable storage and a smooth day

Sample jobs live in `data/store.json`. On the free Render service that file is wiped whenever the service deploys, restarts, or sleeps. The free plan also sleeps after about 15 minutes of quiet, so the first tap after a nap waits on a cold start.

To keep one shared copy of the jobs as people are added:

1. Approve a Postgres database. This branch does not create one and does not upgrade the Render plan.
2. Set `DATABASE_URL` on the server. The app then stores a single document in Postgres and leaves the JSON file unused.
3. Run one web service only. Two servers on the JSON file would overwrite each other.
4. Move off the free plan when a cold start gets in the way of a workday. That costs money, so it waits for approval.
5. Job photos are inside the same document. Before a lot of photos pile up, move them to object storage. That is a later approval.

A small crew fits on one always-on instance. Add a larger instance only if the office and several technicians are on it together and it feels slow.

## Payments

Live charges are off. No Stripe account is connected.

| Connection | Now | Still needs his approval |
| --- | --- | --- |
| Card | Test result on the customer pay link. 4242 succeeds, 4000 declines. A full card number is rejected. The customer signs first. A card surcharge is shown before they confirm. | `STRIPE_SECRET_KEY` (`sk_test_` or `rk_test_`) and `STRIPE_PUBLISHABLE_KEY` (`pk_test_`). Live keys (`sk_live_`, `rk_live_`, `pk_live_`) are refused. |
| Apple Pay | Test button on the customer pay link. It does not talk to Apple. Same surcharge as card. | The same two test keys, with Apple Pay turned on in that Stripe test account. Stripe Checkout then shows the wallet. |
| Google Pay | Test button on the customer pay link. It does not talk to Google. Same surcharge as card. | The same two test keys, with Google Pay turned on in that Stripe test account. |
| Payment link | The worker copies or opens a link. The customer signs, then can use card, Apple Pay, Google Pay, or Zelle. Nothing is texted or emailed. | Stripe test Checkout replaces the card and wallet test buttons when both test keys are set. Zelle stays. |
| Zelle | Ready. QR, payee CROWDER AIR SOLUTIONS LLC, tag `expressairsolutions`. No surcharge. Pending until the office confirms the deposit. | No processor. Only the office confirms the bank deposit. The invoice is created after that confirmation. |
| Tap to Pay | Practice flow only. Stripe Terminal is not used. The same card surcharge is recorded on the practice payment. | A later native app and a Stripe Terminal test account. This website cannot take a real tap. |

Card surcharge defaults to 3%. Set `CARD_SURCHARGE_PERCENT` on the server, or change it in office Settings. `0` turns the surcharge off. The surcharge applies to the job balance only. Tips are not surcharged. Zelle has no surcharge. The surcharge is stored on the payment and shown on the receipt and invoice. It is not counted as payment of the job balance.

Stripe test Checkout needs all three of these server variables. Do not put the values in the repo:

1. `STRIPE_SECRET_KEY` — a test secret (`sk_test_` or `rk_test_`).
2. `STRIPE_PUBLISHABLE_KEY` — the matching test publishable key (`pk_test_`).
3. `STRIPE_WEBHOOK_SECRET` — the signing secret for `POST /api/stripe/webhook`.

Point the Stripe test webhook at `https://<your-host>/api/stripe/webhook` and subscribe to `checkout.session.completed`. A verified test event marks the job paid and creates the invoice. A live event does not mark anything paid. Without both test keys, the page stays on the built-in test buttons. Without the webhook secret, the webhook endpoint refuses the event.

After a card, Apple Pay, Google Pay, or Tap to Pay test payment, or after the office confirms Zelle, the app creates an invoice with the line items, surcharge, tip, payment method, signature, and job photos. In this demo the invoice is only a preview: “Would be texted and emailed to the customer.” Nothing is sent. Mister Brush invoices stay held and would not be sent. Customer contact on the invoice is (470) 470-4078 and support@expressairsolutions.com.

There is no Cash App and no checks. Mister Brush jobs stay do-not-disturb: no customer text, email, or review request.

## CRM

HighLevel location `Dbs7UaJZQxQa9Id1tniu` is recorded. The adapter does not call HighLevel unless both of these are set:

1. `HIGHLEVEL_TOKEN` — a private integration token he creates in HighLevel.
2. `HIGHLEVEL_SEND=1` — only after he says the sample Atlanta jobs are gone and a CRM write is allowed.

Until then every completed job, recorded payment, office Zelle confirmation, note, and signed estimate is stored in the office queue as “Not sent.” Customers are not texted or emailed. Mister Brush rows are marked so no customer message is included.

Do not turn on `HIGHLEVEL_SEND` while the fictional sample day is still the data. Those names would be written into the live CRM.

## What the office queue does by itself

Finishing a job, recording a test payment, confirming a Zelle deposit, adding a note, or signing an estimate updates the queue inside the app. The worker does not get an extra “send to CRM” step. The office checklist is under Settings → Setup checklist. Workers do not see that page.

## Appearance

Light is the same look as the sample. Dark is available from the header, the welcome screen, More, and office settings. Each person on a shared phone keeps their own choice in that browser.
