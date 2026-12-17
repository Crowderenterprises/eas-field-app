# Before this app goes live

The sample demo stays the default. Nothing in this build charges a card, texts or emails a customer, writes to HighLevel, or creates a paid account. The live demo site is unchanged by this branch.

Mr. Crowder has to approve each item below before that connection can leave test mode.

## Sign-in

The welcome list is a sample switch. It is not a lock. This app does not store passwords, and none are saved in the repo.

When he approves an identity provider (a login service the company already uses, or one he chooses):

1. Set `AUTH_MODE=accounts` on the server.
2. Set `AUTH_ISSUER` to that provider’s issuer URL.
3. Set `AUTH_AUDIENCE` to this app.
4. Set `AUTH_JWKS_URL` to that provider’s key URL.
5. Give each worker an account whose sign-in token includes `role` (`owner` or `technician`) and, for a technician, `techId` (`tech_marcus` and the real ids that replace the sample crew).

Until those are set, account sign-in answers “not ready” and the sample switch keeps working. After they are set, a technician’s requests only include that person’s jobs. The office sees every job. Office settings, payouts, and Zelle confirmation stay with the office.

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
| Card | Test result only. 4242 succeeds, 4000 declines. A full card number is rejected. | A card processor and a test key. This build will not turn on live charges. |
| Apple Pay | Test button on the pay page. It does not talk to Apple. | The same processor, plus that processor’s Apple Pay setup. |
| Google Pay | Test button on the pay page. It does not talk to Google. | The same processor, plus that processor’s Google Pay setup. |
| Payment link | Opens this app’s own `/pay` page. Nothing is texted or emailed. | A processor-hosted link, if he wants one. |
| Zelle | Ready. QR, payee CROWDER AIR SOLUTIONS LLC, tag `expressairsolutions`. Pending until the office confirms the deposit. | No processor. The office still matches the bank. |
| Tap to Pay | Practice flow only. Stripe Terminal is not used. | A later native app and a Stripe Terminal test account. This website cannot take a real tap. |

There is no Cash App and no checks. Mister Brush jobs stay do-not-disturb: no customer text, email, or review request.

## CRM

HighLevel location `Dbs7UaJZQxQa9Id1tniu` is recorded. The adapter does not call HighLevel unless both of these are set:

1. `HIGHLEVEL_TOKEN` — a private integration token he creates in HighLevel.
2. `HIGHLEVEL_SEND=1` — only after he says the sample Atlanta jobs are gone and a CRM write is allowed.

Until then every completed job, recorded payment, office Zelle confirmation, note, and signed estimate is stored in the office queue as “Not sent.” Customers are not texted or emailed. Mister Brush rows are marked so no customer message is included.

Do not turn on `HIGHLEVEL_SEND` while the fictional sample day is still the data. Those names would be written into the live CRM.

## What the office queue does by itself

Finishing a job, recording a test payment, confirming a Zelle deposit, adding a note, or signing an estimate updates the queue inside the app. The worker does not get an extra “send to CRM” step. The office checklist is under Settings → Go-live checklist, and on the worker More page under Sign-in and go-live.

## Appearance

Light is the same look as the sample. Dark is available from the header, the welcome screen, More, and office settings. Each person on a shared phone keeps their own choice in that browser.
