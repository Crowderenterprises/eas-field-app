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
| Google sign-in | Built. Off until he turns it on. The sample switch stays the default. | `AUTH_MODE=google`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, optionally `GOOGLE_ALLOWED_EMAILS`, and later `APP_BASE_URL` for a custom domain | About 30 minutes after he creates the Google login. Do not set these yet. |
| Local usernames | Still available as the fallback sign-in. | `AUTH_MODE=local`, `LOCAL_ADMIN_USERNAME`, `LOCAL_ADMIN_PASSWORD` | About 20 minutes if he prefers usernames instead of Google. |
| Office admin and price book | Built. Sample prices are labeled sample. | None | Ready in the sample demo. A real price list can be imported later. |
| Google review button | Built. The button opens the review page. Nothing is sent. | None | Ready. Mister Brush jobs do not show the button. |
| HighLevel CRM | Two-way sync is built and stays dry-run. Nothing is sent. | Later: `HIGHLEVEL_TOKEN`, `HIGHLEVEL_LOCATION_ID`, `HIGHLEVEL_WEBHOOK_SECRET`, and `HIGHLEVEL_SEND=1` only after the sample day is gone | About 30 minutes after he creates the token. Do not turn send on yet. |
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

## Google sign-in

Google sign-in is built and stays off. The sample welcome list is still what the demo uses. Do not set these values until he asks to turn Google sign-in on.

When he wants Google sign-in, these server names are used. Do not put the values in the repo, a screenshot, or a chat:

1. `AUTH_MODE=google`
2. `GOOGLE_CLIENT_ID` — the client id from the Google screen below.
3. `GOOGLE_CLIENT_SECRET` — the client secret from that same screen.
4. `GOOGLE_ALLOWED_EMAILS` — optional. A comma-separated list of Google emails. If this is set, the email must be on this list and on the office list.

The office list is the one that matters day to day. Only a Google account the office has added on Admin can sign in. The office picks the role: owner, office, or technician. A technician types their full name the first time they sign in. After that, each job, payment, photo, invoice, and audit entry keeps that name and the user id.

Local usernames stay available. To use them instead, set `AUTH_MODE=local` and leave Google sign-in off.

### Google setup, written for someone who does not write code

Do these steps in a browser. Have the website address of the app ready. For the current demo that address is the Render site he already uses. Do not change the live demo while doing this unless he asks.

1. Open [https://console.cloud.google.com/](https://console.cloud.google.com/) and sign in with the Google account that should own this login.
2. At the top, open the project menu and choose **New project**. Name it `Express Air sign-in`. Click **Create**, then make sure that project is selected.
3. In the search bar, type **Google Auth Platform** or **OAuth consent screen** and open it.
4. Choose **Get started** if Google asks. Set the app name to `Express Air Solutions`. Set the support email to `support@expressairsolutions.com`. Do not use a personal Gmail address on this screen.
5. For the audience, choose **External** if the crew uses ordinary Google accounts. Save.
6. Open **Clients** or **Credentials**, then **Create client**. Choose **Web application**. Name it `Express Air field app`.
7. Under **Authorized JavaScript origins**, add `https://eas-field-app.onrender.com`.
8. Under **Authorized redirect URIs**, add `https://eas-field-app.onrender.com/api/auth/google/callback`. That is the callback this app uses on the current demo host. Do not set `APP_BASE_URL` yet. Later, if he uses a custom domain, set `APP_BASE_URL` to that address with `https://` and no path, and add the same callback path on that domain in Google.
9. Click **Create**. Google shows a client id and a client secret. Copy them somewhere private. Do not paste them into email, chat, or this repo.
10. On the app server, set `AUTH_MODE=google`, `GOOGLE_CLIENT_ID`, and `GOOGLE_CLIENT_SECRET`. Restart the app. The sample demo should stay unchanged until those values are set.
11. Sign in as the owner or office, open **Admin**, and add each person’s Google email with the right role. A person who is not on that list cannot sign in.
12. Ask one technician to sign in and type their full name. Confirm a job they touch shows that name.

If Google says the app is in testing, add each person’s Google email under the audience’s test users before they try to sign in.

## Office admin, pay, and the price book

Owner and office can open **Admin**. A technician cannot.

Each technician has their own pay method. The office picks one of three:

- a percent of the job total before tips and the card fee
- a percent of the job total after parts and materials
- a flat amount per job type

Parts and materials come from a price-book category named `Add-ons/Materials`, or from a checkbox the office sets on that job line. Tips go 100% to the technician. The older house and split choices stay in the saved data so a later change can use them, and they are not shown on Admin. Service areas are ZIP codes only. The office can paste a list of ZIPs onto a technician, and can move a ZIP from one technician to another. That move is kept in the ZIP history. A new job suggests the technician whose ZIPs include the customer ZIP. The office can pick someone else. Each pay change is logged with the effective date. A job that was already completed keeps the pay rule from the day it was done.

A technician can open Money and see only their own pay summary, including how each commission amount was calculated.

The price book has a category, item, unit, price, active flag, and sort order. Owner and office edit it. A new job starts from the current book. A technician can add a custom line, or change a price or quantity, on that job only. The standard book does not change. The office sees a “changed from standard” flag on those lines.

The sample items are labeled sample. When the real list is ready, import a CSV with the columns `category`, `item`, `unit`, `recommended_price`. Importing updates the book. Jobs already booked keep the prices they already have.

## Google review button

The invoice and the job-complete screen show **Leave us a review**. The button opens `https://g.page/r/CT6yCU38fsPUEAI/review`. The app does not text or email the customer. Mister Brush jobs do not show the button.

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
| Card | Test result on the customer pay link. 4242 succeeds, 4000 declines. A full card number is rejected. The customer signs first, then chooses credit, debit, or prepaid. The credit-card fee is shown before they confirm. | `STRIPE_SECRET_KEY` (`sk_test_` or `rk_test_`) and `STRIPE_PUBLISHABLE_KEY` (`pk_test_`). Live keys (`sk_live_`, `rk_live_`, `pk_live_`) are refused. |
| Apple Pay | Test button on the customer pay link. It does not talk to Apple. The fee applies only if that wallet card is credit. | The same two test keys, with Apple Pay turned on in that Stripe test account. |
| Google Pay | Test button on the customer pay link. It does not talk to Google. The fee applies only if that wallet card is credit. | The same two test keys, with Google Pay turned on in that Stripe test account. |
| Payment link | The worker copies or opens a link. The customer signs, then pays. The page says “Pay over time with Affirm or Klarna.” Test buttons are ordered Card, Apple Pay, Google Pay, Zelle, Affirm, Klarna, Amazon Pay, Link. Nothing is texted or emailed. | With both test keys, the pay page uses the Stripe Payment Element, a deferred intent, and automatic payment methods. `paymentMethodOrder` is card, Apple Pay, Google Pay, Affirm, Klarna, Amazon Pay, Link. ACH, crypto, and Cash App Pay are excluded. Zelle stays on the page after the Stripe methods, because Zelle is not a Stripe method. |
| Zelle | Ready. QR, payee CROWDER AIR SOLUTIONS LLC, tag `expressairsolutions`. No fee. Pending until the owner confirms the deposit. | No processor. Only the owner confirms the bank deposit. The invoice is created after that confirmation. |
| Tap to Pay | The job pay screen has a Tap to Pay button. The tech picks a tip, then credit, debit, prepaid, or skip. Credit uses the job total plus the processing-cost surcharge when `SURCHARGE_ENABLED` is on. The button opens Payment for Stripe. The return page marks the job paid only after this app checks the charge with Stripe. The webhook stays as a backup. Office Settings can switch the provider to the Stripe Dashboard app. The practice tap is still available. | Payment for Stripe, signed in to the same Stripe test account. Set `APP_BASE_URL` to the https site address so the callback is `https://<host>/tap/return`. The Dashboard app remains under Other ways. |

The credit card surcharge is off until `SURCHARGE_ENABLED` is `true`. Leave it off until 30 days after written notice to Stripe. When it is on, each credit card payment is charged the real processing cost, rounded to the cent, and never more than 3% of the job total. Online cards default to 2.9% + $0.30 (`ONLINE_CARD_FEE_PERCENT`, `ONLINE_CARD_FEE_FIXED`). In-person Tap to Pay defaults to 2.7% + $0.15 (`TAP_CARD_FEE_PERCENT`, `TAP_CARD_FEE_FIXED`): Stripe’s 5 cents plus the 10-cent tap fee. `TAP_APP_FEE_PERCENT` defaults to 0. Set it to 1.2 only after Stripe confirms in writing that the Payment for Stripe app fee counts as our cost. The surcharge applies only when the card funding is credit, and only to the job balance. Debit cards, prepaid cards, debit run as credit, Apple Pay or Google Pay backed by debit, Affirm, Klarna, Amazon Pay, Link backed by a bank, Zelle, and cash have no surcharge. If funding is unknown, no surcharge is added. Tips are not surcharged. The price book does not include this fee, and there is no cash discount on top of it. The estimate, pay page, and booking text say a surcharge of up to 3% is added to credit card payments, that this is not greater than our cost of accepting credit cards, and that no surcharge applies to debit cards, cash, Zelle, or financing. Before the customer confirms, the page shows the exact dollar amount. The receipt and invoice show the surcharge as its own line. US bank account (ACH), crypto, and Cash App Pay are not offered.

With Stripe test keys, the pay page collects the payment method first, checks `card.funding` on the server, and adds the fee only when funding is `credit`. The charged surcharge is the lowest of our processing cost, 3% of the job, and Stripe’s `maximum_amount` for that card. If Stripe’s maximum is lower, the PaymentIntent and the quote are lowered to that maximum. If the maximum is 0 or the card cannot be surcharged, no fee is added and the payment still goes through. The customer sees that fee before confirming. Estimates and pay links at or over the pay-over-time amount show “Pay over time available.” The default is $500, and office Settings can change it. A payment that is still processing does not create an invoice until it succeeds.

Stripe test mode on Render needs these environment variables. Do not put the values in the repo:

1. `STRIPE_SECRET_KEY` — a test secret (`sk_test_` or `rk_test_`).
2. `STRIPE_PUBLISHABLE_KEY` — the matching test publishable key (`pk_test_`).
3. `STRIPE_WEBHOOK_SECRET` — the signing secret for the webhook.
4. `APP_BASE_URL` — the https site address, with no path. Payment for Stripe returns to `/tap/return` on that address.
5. `SURCHARGE_ENABLED` — leave unset or `false` until 30 days after written notice to Stripe. `true` turns the credit card surcharge on.
6. `ONLINE_CARD_FEE_PERCENT` and `ONLINE_CARD_FEE_FIXED` — optional. Defaults are `2.9` and `0.30`.
7. `TAP_CARD_FEE_PERCENT` and `TAP_CARD_FEE_FIXED` — optional. Defaults are `2.7` and `0.15`.
8. `TAP_APP_FEE_PERCENT` — optional. Default `0`. Use `1.2` only after Stripe confirms in writing that the Payment for Stripe app fee counts as our cost.

The webhook URL path is `/api/stripe/webhook`. On Render that is `https://<your-host>/api/stripe/webhook`.

Subscribe the Stripe test webhook to these events:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `payment_intent.processing`
- `payment_intent.succeeded`
- `payment_intent.payment_failed`
- `charge.succeeded`

A bank payment can stay in processing. The invoice is final only when the payment succeeds. A failed payment does not create an invoice. A live event does not mark anything paid. Payment for Stripe returns to `/tap/return`. That page reads the callback, then the server checks the charge or PaymentIntent with Stripe, including the amount and metadata `job_id`, before the job is marked paid. The callback URL alone is not trusted. The webhook stays as a backup and matches metadata `job_id` or `eas_ref` first, then the EAS reference, then one exact amount on the same day for a tech’s open job. If that is not unique, the payment goes to the office Unmatched payments list. A repeated event or return for the same Stripe payment id is ignored. If the tech picked credit and Stripe shows debit, prepaid, or unknown funding, the surcharge is refunded automatically, the audit log records it, and the office Unmatched payments page lists the refund. If that refund does not finish, the same list marks it as still needed. A later sale refund returns the surcharge in proportion to the refunded amount. Without both test keys, the page stays on the built-in test buttons, and a Tap to Pay return cannot mark a job paid. Without the webhook secret, the webhook endpoint refuses the event.

After a succeeded card or other Stripe test payment, or after the owner confirms Zelle, the app creates an invoice with the line items, fee, tip, payment method, signature, and job photos. In this demo the invoice is only a preview: “Would be texted and emailed to the customer.” Nothing is sent. Mister Brush invoices stay held and would not be sent. Customer contact on the invoice is (470) 470-4078 and support@expressairsolutions.com.

Checks are not accepted. Mister Brush jobs stay do-not-disturb: no customer text, email, or review request.

## CRM

HighLevel location `Dbs7UaJZQxQa9Id1tniu` is recorded. The office can open Settings → CRM dry-run and see the contact, note, tags, pipeline stage, calendar, and photo files that would be uploaded. Nothing is sent from that screen.

Pipeline, stage, and calendar ids live in `config/highlevel.json`. The office can change that file later. The sync code reads the file and does not hardcode those ids.

Marketing Pipeline `7SAK9b47NECdXNjFN0d4`:

- New lead → New Lead
- Estimate sent or quoted → Consultation & Quote
- Inspection → Site Assessment / Inspection
- Job booked → Job Scheduled
- Job completed → Service Performed
- Paid → Post-Service Follow-Up
- Review asked → Review Request. The stage move is recorded. The review request message is never sent.

Calendars:

- Air duct, and the default calendar → Air Duct Cleaning
- Dryer vent
- Chimney
- Inspection
- Mister Brush jobs → the Mister Brush calendar

The personal calendar is blocked and is never written.

Photos are planned as real file uploads to HighLevel media. The invoice and the contact note then link those files. In this dry-run the preview shows the file name, type, and size that would be uploaded. Nothing is uploaded while send is off.

Two-way sync is built and stays in dry-run. From the app toward HighLevel, a send would include contacts, opportunities and pipeline stage, appointments on the mapped calendar, notes, tags, invoices with photo files, products from the price book, payments, and media uploads. From HighLevel toward the app, workflows can post contact, appointment, and opportunity changes to `POST /api/highlevel/webhook`. A periodic pull can also catch anything the webhook missed. Ids are mapped both ways. If both sides changed, the newer write wins and the audit log records it. The same webhook event is ignored the second time. Mister Brush contacts stay do-not-disturb. No customer message is ever sent. Conversation and message permissions are not used.

The adapter does not call HighLevel unless both of these are set:

1. `HIGHLEVEL_TOKEN` — a private integration token he creates in HighLevel.
2. `HIGHLEVEL_SEND=1` — only after he says the sample Atlanta jobs are gone and a CRM write is allowed.

Also document these, and do not set them yet:

3. `HIGHLEVEL_LOCATION_ID` — `Dbs7UaJZQxQa9Id1tniu`.
4. `HIGHLEVEL_WEBHOOK_SECRET` — a shared secret. HighLevel workflows send it in the `x-highlevel-secret` header. If this is unset, the webhook refuses the post.
5. `HIGHLEVEL_PULL_MINUTES` — optional. How often the pull runs after send is turned on. The default is 15. The pull does not start while send is off.

Until send is on, every completed job, recorded payment, owner Zelle confirmation, note, and signed estimate is stored in the office queue as “Not sent.” Customers are not texted or emailed. Mister Brush rows are marked do-not-disturb, the customer phone and email stay blank on the dry-run, and no customer message is included.

Do not turn on `HIGHLEVEL_SEND` while the fictional sample day is still the data. Those names would be written into the live CRM.

### HighLevel private integration scopes

In HighLevel, open the sub-account, then Settings → Private Integrations → Create new Integration. Turn on only these scopes:

- `contacts.readonly` and `contacts.write` — contacts, notes, and tags
- `opportunities.readonly` and `opportunities.write` — opportunities and pipeline stage
- `calendars.readonly` — find the calendar
- `calendars/events.readonly` and `calendars/events.write` — appointments
- `medias.write` — upload job photos as files
- `invoices.readonly` and `invoices.write` — invoices and recorded payments
- `products.readonly` and `products.write` — price book products
- `products/prices.readonly` and `products/prices.write` — product prices
- `payments/transactions.readonly` — read payments already in HighLevel

Do not turn on conversation or message scopes. Those are the ones that can text or email a customer.

After the token is created, put it in `HIGHLEVEL_TOKEN` on the server only. Leave `HIGHLEVEL_SEND` off until he says the sample jobs are gone.

A HighLevel workflow can post to `https://<your-host>/api/highlevel/webhook` with header `x-highlevel-secret` and a JSON body that includes `type` (`contact`, `appointment`, or `opportunity`), `id`, and `updatedAt`.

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
