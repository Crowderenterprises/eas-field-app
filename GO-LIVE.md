# Before this app goes live

The sample demo stays the default. Nothing in this build charges a card, texts or emails a customer, writes to HighLevel, writes to Google Calendar, or creates a paid account. The live demo site is unchanged by this branch.

Mr. Crowder has to approve each remaining connection before it can leave test mode. Items already built on this branch need no new paid service.

## Checklist

| Item | Status on this branch | Env vars | Rough time once approved |
| --- | --- | --- | --- |
| Sample demo | Default. The welcome list is still a sample switch. | None | Already on |
| Usernames, roles, audit log, CSV export | Built. Off until sign-in is turned on. | `AUTH_MODE=local`, `LOCAL_ADMIN_USERNAME`, `LOCAL_ADMIN_PASSWORD` | About 20 minutes to set the three server values and add each login |
| Shared Postgres storage | Code is ready. No database is created here. | `DATABASE_URL` | About 30 minutes after he approves a database. This branch does not buy one. |
| Nightly database backup | Command is ready. Not scheduled on the free host. | `DATABASE_URL` already set on that server | About 10 minutes to add a nightly cron on a machine that can reach the database |
| Google Calendar | Dry-run only. Booked jobs are logged. Google is not called. | Later, only if he approves: `GOOGLE_CALENDAR_ID`, `GOOGLE_CALENDAR_CLIENT_EMAIL`, `GOOGLE_CALENDAR_PRIVATE_KEY`, `GOOGLE_CALENDAR_SEND=1` | About 30 minutes after he creates the calendar login. Do not set these yet. |
| HighLevel CRM | Dry-run screen only. Nothing is sent. | Later: `HIGHLEVEL_TOKEN`, and `HIGHLEVEL_SEND=1` only after the sample day is gone | About 20 minutes after he creates the token. Do not turn send on yet. |
| Stripe test Checkout | Prepared. Not connected. Live keys are refused. | `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | About 30 minutes after a Stripe test account exists. This branch does not create one. |
| Live card charges | Off | A live Stripe decision, plus live keys | Waits for his decision |
| Always-on hosting | Free plan still sleeps | A paid plan decision | Waits for his decision |
| Real customer messages | Off. Mister Brush stays do-not-disturb. | A later messaging decision | Waits for his decision |

Do not put passwords, tokens, or connection strings in the repo, a screenshot, or a chat.

## Sign-in

The welcome list is a sample switch. It is not a lock. No passwords are saved in this repo or in the sample data.

Workers, the office, and the owner can have usernames inside this app. A paid login service is not required. Leave this off until he is ready. The sample switch keeps working until then.

When he wants usernames:

1. Set `AUTH_MODE=local` on the server.
2. Set `LOCAL_ADMIN_USERNAME` to the owner username.
3. Set `LOCAL_ADMIN_PASSWORD` on the server only.
4. Open the app, sign in as that owner, and add each person from Settings → Logins.

Roles:

- A technician sees only their jobs. They cannot confirm Zelle, change prices, or see another technician’s pay rate.
- Office sees every job. Office can add and disable technician and office logins.
- The owner can do the office work, confirm a Zelle deposit, open the audit log, and export jobs, invoices, and payments.

Passwords are stored with bcrypt. An older hash is accepted once and replaced on the next successful sign-in. A session lasts 12 hours. Five bad sign-in tries from the same address and username pause that login for 15 minutes.

The audit log records payments, price changes, Zelle confirmations, and login changes. Only the owner can open it.

An outside login service is optional. If he already has one and prefers it, set `AUTH_MODE=accounts` plus `AUTH_ISSUER`, `AUTH_AUDIENCE`, and `AUTH_JWKS_URL`. The token needs `role` (`owner`, `office`, or `technician`) and, for a technician, `techId`.

## Durable storage and a smooth day

Sample jobs live in `data/store.json`. On the free Render service that file is wiped whenever the service deploys, restarts, or sleeps. The free plan also sleeps after about 15 minutes of quiet, so the first tap after a nap waits on a cold start.

To keep one shared copy of the jobs as people are added:

1. Approve a Postgres database. This branch does not create one and does not upgrade the Render plan.
2. Set `DATABASE_URL` on the server. The app then stores a single document in Postgres and leaves the JSON file unused.
3. The app applies its own migrations on startup and locks that document while a save is in progress, so two people editing different jobs do not overwrite each other.
4. Move off the free plan when a cold start gets in the way of a workday. That costs money, so it waits for approval.
5. Job photos are inside the same document. Before a lot of photos pile up, move them to object storage. That is a later approval.

A small crew fits on one always-on instance. Add a larger instance only if the office and several technicians are on it together and it feels slow.

Load-test notes from a local run are in `LOAD-TEST.md`.

## Nightly backup

No paid backup service is used. On a machine that already has `pg_dump` and `DATABASE_URL`:

```bash
scripts/backup-db.sh
```

The script writes a timestamped dump under `backups/` and does not print the connection string. Keep those files off the web server’s public folder.

A nightly schedule, on that same machine:

```bash
15 2 * * * cd /path/to/eas-field-app && scripts/backup-db.sh >> /var/log/eas-backup.log 2>&1
```

`DATABASE_URL` has to be present in that cron environment. Do not paste it into the crontab line if the log or the crontab can be read by someone else. The free Render disk is wiped on restart, so a dump that lives only on that disk is not a backup. Copy the dump to a machine he already controls.

## Payments

Live charges are off. No Stripe account is connected.

| Connection | Now | Still needs his approval |
| --- | --- | --- |
| Card | Test result on the customer pay link. 4242 succeeds, 4000 declines. A full card number is rejected. The customer signs first. A card surcharge is shown before they confirm. | `STRIPE_SECRET_KEY` (`sk_test_` or `rk_test_`) and `STRIPE_PUBLISHABLE_KEY` (`pk_test_`). Live keys (`sk_live_`, `rk_live_`, `pk_live_`) are refused. |
| Apple Pay | Test button on the customer pay link. It does not talk to Apple. Same surcharge as card. | The same two test keys, with Apple Pay turned on in that Stripe test account. Stripe Checkout then shows the wallet. |
| Google Pay | Test button on the customer pay link. It does not talk to Google. Same surcharge as card. | The same two test keys, with Google Pay turned on in that Stripe test account. |
| Payment link | The worker copies or opens a link. The customer signs, then can use card, Apple Pay, Google Pay, or Zelle. Nothing is texted or emailed. | Stripe test Checkout replaces the card and wallet test buttons when both test keys are set. Zelle stays. |
| Zelle | Ready. QR, payee CROWDER AIR SOLUTIONS LLC, tag `expressairsolutions`. No surcharge. Pending until the owner confirms the deposit. | No processor. Only the owner confirms the bank deposit. The invoice is created after that confirmation. |
| Tap to Pay | Practice flow only. Stripe Terminal is not used. The same card surcharge is recorded on the practice payment. | A later native app and a Stripe Terminal test account. This website cannot take a real tap. |

Card surcharge defaults to 3%. Set `CARD_SURCHARGE_PERCENT` on the server, or change it in office Settings. `0` turns the surcharge off. The surcharge applies to the job balance only. Tips are not surcharged. Zelle has no surcharge. The surcharge is stored on the payment and shown on the receipt and invoice. It is not counted as payment of the job balance.

Stripe test Checkout needs all three of these server variables. Do not put the values in the repo:

1. `STRIPE_SECRET_KEY` — a test secret (`sk_test_` or `rk_test_`).
2. `STRIPE_PUBLISHABLE_KEY` — the matching test publishable key (`pk_test_`).
3. `STRIPE_WEBHOOK_SECRET` — the signing secret for `POST /api/stripe/webhook`.

Point the Stripe test webhook at `https://<your-host>/api/stripe/webhook` and subscribe to `checkout.session.completed`. A verified test event marks the job paid and creates the invoice. A live event does not mark anything paid. Without both test keys, the page stays on the built-in test buttons. Without the webhook secret, the webhook endpoint refuses the event.

After a card, Apple Pay, Google Pay, or Tap to Pay test payment, or after the owner confirms Zelle, the app creates an invoice with the line items, surcharge, tip, payment method, signature, and job photos. In this demo the invoice is only a preview: “Would be texted and emailed to the customer.” Nothing is sent. Mister Brush invoices stay held and would not be sent. Customer contact on the invoice is (470) 470-4078 and support@expressairsolutions.com.

There is no Cash App and no checks. Mister Brush jobs stay do-not-disturb: no customer text, email, or review request.

## CRM

HighLevel location `Dbs7UaJZQxQa9Id1tniu` is recorded. The office can open Settings → CRM dry-run and see the contact, note, tags, and invoice with photos that would be written. Nothing is sent from that screen.

The adapter does not call HighLevel unless both of these are set:

1. `HIGHLEVEL_TOKEN` — a private integration token he creates in HighLevel.
2. `HIGHLEVEL_SEND=1` — only after he says the sample Atlanta jobs are gone and a CRM write is allowed.

Until then every completed job, recorded payment, owner Zelle confirmation, note, and signed estimate is stored in the office queue as “Not sent.” Customers are not texted or emailed. Mister Brush rows are marked do-not-disturb, the customer phone and email stay blank on the dry-run, and no customer message is included.

Do not turn on `HIGHLEVEL_SEND` while the fictional sample day is still the data. Those names would be written into the live CRM.

## Google Calendar

The calendar adapter is off. Booked jobs are recorded as a dry-run under Settings → Calendar dry-run. The log says what event would be created or updated. Google is not called.

These names are reserved for later. Do not set them on the live demo:

1. `GOOGLE_CALENDAR_ID`
2. `GOOGLE_CALENDAR_CLIENT_EMAIL`
3. `GOOGLE_CALENDAR_PRIVATE_KEY`
4. `GOOGLE_CALENDAR_SEND=1`

Even if those are set later, this build still stays on dry-run until he approves a live calendar write.

## What the office queue does by itself

Finishing a job, recording a test payment, confirming a Zelle deposit, adding a note, or signing an estimate updates the queue inside the app. The worker does not get an extra “send to CRM” step. The office checklist is under Settings → Setup checklist. Workers do not see that page.

## Appearance

Light is the same look as the sample. Dark is available from the header, the welcome screen, More, and office settings. Each person on a shared phone keeps their own choice in that browser.
