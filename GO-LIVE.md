# Before this app goes live

The sample demo stays the default. Nothing in this build charges a card, texts or emails a customer, writes to HighLevel, writes to Google Calendar, or creates a paid account. The live demo site is unchanged by this branch.

Mr. Crowder has to approve each remaining connection before it can leave test mode. Items already built on this branch need no new paid service.

## Checklist

| Item | Status on this branch | Env vars | Rough time once approved |
| --- | --- | --- | --- |
| Sample demo | Default. The welcome list is still a sample switch. | None | Already on |
| Usernames, roles, audit log, CSV export | Audit log and CSV export are built. Live sign-in is Google, not an app password. | `AUTH_MODE=google`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, `OWNER_GOOGLE_EMAILS` | About 30 minutes after the Google client exists |
| Shared Postgres storage | Code is ready. No database is created here. | `DATABASE_URL` | About 30 minutes after he approves a database. This branch does not buy one. |
| Nightly database backup | Command is ready. Not scheduled on the free host. | `DATABASE_URL` already set on that server | About 10 minutes to add a nightly cron on a machine that can reach the database |
| Google Calendar | Dry-run only. Booked jobs are logged. Google is not called. | Later, only if he approves: `GOOGLE_CALENDAR_ID`, `GOOGLE_CALENDAR_CLIENT_EMAIL`, `GOOGLE_CALENDAR_PRIVATE_KEY`, `GOOGLE_CALENDAR_SEND=1` | About 30 minutes after he creates the calendar login. Do not set these yet. |
| Google sign-in | Built. Off until he turns it on. The sample switch stays the default. | `AUTH_MODE=google`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, `OWNER_GOOGLE_EMAILS`, optionally `GOOGLE_ALLOWED_EMAILS` and `ALLOWED_USERS`, and later `APP_BASE_URL` for a custom domain | About 30 minutes after he creates the Google login. Do not set these yet. |
| Local usernames | Not the live sign-in. Google is the sign-in. | Leave `AUTH_MODE` unset, or set `AUTH_MODE=google` | Do not turn on app passwords for the live app. |
| Office admin and price book | Built. Sample prices are labeled sample. | None | Ready in the sample demo. A real price list can be imported later. |
| Google review request | One button, Send review request. It texts a valid phone, emails an email, and does both when both are on the CRM contact. | `HIGHLEVEL_TOKEN` and `HIGHLEVEL_SEND=1`, with sample data off | Mister Brush and DND contacts are skipped. |
| HighLevel CRM | Two-way sync is built and stays dry-run. Nothing is sent. | Later: `HIGHLEVEL_TOKEN`, `HIGHLEVEL_LOCATION_ID`, `HIGHLEVEL_WEBHOOK_SECRET`, and `HIGHLEVEL_SEND=1` only after the sample day is gone | About 30 minutes after he creates the token. Do not turn send on yet. |
| Stripe test Checkout | Prepared. Not connected. Live keys are refused. | `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | About 30 minutes after a Stripe test account exists. This branch does not create one. |
| Live card charges | Off until `LIVE_PAYMENTS=1` | `LIVE_PAYMENTS=1`, `STRIPE_SECRET_KEY` (`sk_live_` or `rk_live_`), `STRIPE_PUBLISHABLE_KEY` (`pk_live_`), and the live `STRIPE_WEBHOOK_SECRET` | Waits for his decision. Leave `LIVE_PAYMENTS` unset until then. |
| Always-on hosting | Free plan still sleeps | A paid plan decision | Waits for his decision |
| Real customer messages | Off. Mister Brush stays do-not-disturb. | A later messaging decision | Waits for his decision |

## Live pilot

Everything stays in test mode until he approves going live. The sample demo stays the default.

1. `SAMPLE_DATA` — leave unset or `on` for the sample day. `off` starts with no sample technicians, customers, jobs, or payments. The only account is Mr. Crowder, who can open the office and work jobs as the technician.
2. Google sign-in — `SAMPLE_DATA` on keeps the sample identity switch even if Google keys are present. Set `AUTH_MODE=google` to test real Google sign-in while sample data stays on. If `SAMPLE_DATA=off` and Google sign-in is not ready, the app refuses app pages and shows “Sign-in not configured.”
3. `LIVE_PAYMENTS=1` — allows `sk_live_` and `rk_live_` keys, plus the matching `pk_live_` key. Without it, live keys are refused. The webhook uses `STRIPE_WEBHOOK_SECRET`, including a live secret. For a live Terminal tap, set `STRIPE_LIVE_SECRET_KEY` to the live restricted key, `STRIPE_LIVE_WEBHOOK_SECRET` to the live webhook signing secret, and `LIVE_PAYMENTS=1`. The matcher then accepts live `payment_intent.succeeded` and `charge.succeeded` events for card-present payments. The webhook itself is signed with the webhook secret, not the restricted key. If the key is used to rebuild paid jobs after a restart, the minimum permission is PaymentIntents read (`payment_intent_read`) for `GET /v1/payment_intents` and `GET /v1/payment_intents/search`. Charge read (`charge_read`) is needed only if a later check reads `GET /v1/charges`. No write permission is required for matching.
4. `TAP_APP` — `stripe_terminal` (default), `stripe_dashboard`, or `payment_for_stripe`. Stripe Terminal and the Dashboard app do not take an amount from this app. The tap screen shows the amount in large numbers, copies a description such as `EAS-helen | Helen Cho | Air duct cleaning, Dryer vent | 12/26`, shows Copy description, and the button says Open Stripe Terminal. Terminal’s amount screen is a keypad and does not accept a paste, so the tech types the amount shown above. The hint is: In Terminal: type the amount shown above, paste into Description, then Charge. Android opens `intent://#Intent;package=com.stripe.standalonepos.android;S.browser_fallback_url=<Play Store>;end`. iPhone uses `STRIPE_TERMINAL_IOS_URL` when that value is set. Leave it unset until the phone test names the link that opens the app. The default is the App Store page `https://apps.apple.com/us/app/stripe-terminal/id6785687390`, which shows Open when the app is installed. Stripe does not document a URL scheme for the Terminal phone app.
5. `HIGHLEVEL_TOKEN` and `HIGHLEVEL_LOCATION_ID` — with `SAMPLE_DATA=off`, the pull reads last week through the next 8 weeks (Monday to Sunday, America/New_York) from the approved calendars only. `HIGHLEVEL_CALENDAR_IDS` can narrow that list. The default is `3sxeoDNEVED11Veg7SZC`, `CNxLh9BFTMyTKqOI1mZh`, `wndZ45o0L2YaCMdSUlnZ`, `04TUmQ40zQ6XLv8jKJkw`, `r3rZ6Zr0bDJHxKNk2vcH`, and `wEAEErenKMTa4CU0Z6ae`. The pull runs every `HL_PULL_INTERVAL_SECONDS` (default 120). An office open or Refresh also pulls, at most once per 60 seconds. Office can also press Sync CRM now on the Customers page. `HL_NEW_JOBS_UNASSIGNED` defaults to on, so a newly pulled booking stays unassigned until the office assigns it. Set it to `off` to map the HighLevel user on create. Later pulls do not replace an assignment the office already saved. Office can run Import CRM history on the Customers page to pull every appointment from January 1, 2026 through today. That import is safe to run again and does not duplicate jobs already linked by appointment id. Each technician opens Today and sees today's jobs above the week view, and only their own jobs in that window. A scheduled job shows On my way and Directions. On my way uses the same text guard as the pay link. Start job records the start time and sets In progress. Items and Add item appear only after that. The personal calendar `mKxDCIQtDOqqIXfodnEn` is never read or written. The cache is memory only. Import can run again without duplicating jobs. Writes back stay behind `HIGHLEVEL_SEND=1`, which stays off.
6. `OFFICE_CONFIG` — optional JSON that survives a Render restart. It holds technicians, commission, ZIP areas, HighLevel user ids, and an optional price book. If it is unset, the price book already in the app is the default, and the only technician is Mr. Crowder.
7. `DATABASE_URL` — optional. The pilot does not need a database.
8. `GHL_FILE_FIELD_ID` — optional file-upload custom field id. The estimates app uses the same idea with `GHL_SIGNED_PDF_FIELD_ID`, and that name is accepted too.
9. `EAS_ESTIMATES_URL` defaults to `https://estimates.expressairsolutions.com`. `EAS_ESTIMATES_API_KEY` is the bearer token the estimates app expects as `ESTIMATE_API_TOKEN`. Send estimate creates the estimate there and texts the returned signing link. The job screen checks `GET /api/v1/estimates/:token` until the estimate is approved. `EAS_ESTIMATES_WEBHOOK_TOKEN` is optional. When it is set, the estimates app can post `estimate.signed` to `/api/estimates/signed` with that bearer token. If the key is missing, send estimate is blocked and nothing is sent. The estimates app itself is not changed by this branch.
10. Payment stays locked until the customer signs. The server refuses a PaymentIntent, the public pay page charge, Tap to Pay, the texted pay link, Zelle instructions, and a manual mark-paid with “The customer needs to sign the estimate first.” There is no office override.
11. `SURCHARGE_ENABLED` stays off by default. `SURCHARGE_START_DATE` defaults to `2027-01-26`, so a surcharge stays off before that date even if the flag is on. `SURCHARGE_WALLETS` defaults on: Apple Pay, Google Pay, and Amazon Pay use the funding type of the card underneath. Set it to `off` to leave those wallets unsurcharged. `DISCLOSURE_APPROVED` stays off by default. The draft surcharge wording in `shared/surchargeCopy.ts` renders only when `SURCHARGE_ENABLED` is on, the start date has passed, and `DISCLOSURE_APPROVED` is on.

## Where a filed document goes

HighLevel’s public API cannot place a file in the contact Documents tab under Internal/Private. HighLevel closed that request in 2026. The app files each PDF and photo in these places instead, and only when `HIGHLEVEL_SEND=1`:

1. Media Storage folder `Clients/<First Last> - <contactId>`. The parent folder is `Clients`. Endpoints: `GET /medias/files`, `POST /medias/folder`, `POST /medias/upload-file` with `parentId`. Scope: `medias.write` to upload, `medias.readonly` to find the folder.
2. If `GHL_FILE_FIELD_ID` is set, the same file is uploaded to that contact file field with `POST /forms/upload-custom-files?contactId=&locationId=`. The form field name is `<fieldId>_<uuid>`. Scope: `forms.write`. HighLevel lists form uploads on the contact Documents tab under Received, in the forms folder. That is not the Internal/Private folder the team used by hand.
3. A contact note with the file name and the media link. Endpoint: `POST /contacts/:contactId/notes`. Scope: `contacts.write`.

File names: `Estimate_<First>_<Last>_<EstimateNo>.pdf`, `Estimate_<First>_<Last>_<EstimateNo>_SIGNED.pdf`, `Estimate_<First>_<Last>_<EstimateNo>_CO1.pdf`, `Invoice_<First>_<Last>_<InvoiceNo>.pdf`, `Invoice_<First>_<Last>_<InvoiceNo>_PAID.pdf`, and `Receipt_<First>_<Last>_<InvoiceNo>.pdf`. Invoice PDFs have the job photos as pages after the invoice, labeled like `Flue BEFORE` and `Flue AFTER`. A change order PDF is filed with a contact note when `HIGHLEVEL_SEND=1`.

Before the estimate is signed, the Estimate screen changes the items, including price and quantity. A technician, the owner, and the office can edit items at any time. After signing, the same screen creates a change order. The customer signs it on the tech phone or from a texted link. Payment stays locked until that change order is signed. After payment or close, adding items reopens the job with a new balance due. The final invoice shows the original items, the change orders, and the payments received. Each job has a short number, and the customer-facing reference is `EAS-1001` and up.

Job status, line items, totals, tips, payment method, and the Stripe PaymentIntent id are written as a contact note, contact tags (`job-on-my-way`, `job-started`, `job-completed`, `paid-card`, `paid-zelle`, `paid-tap`, `zelle-pending`), and the appointment status (`PUT /calendars/events/appointments/:eventId` with `toNotify: false`). Custom fields are updated only when the location already has `eas_job_status`, `eas_line_items`, `eas_total`, `eas_tip`, `eas_payment_method`, `eas_payment_status`, or `eas_stripe_payment_intent`. Reads used on restart: `GET /calendars/events`, `GET /contacts/:contactId`, `GET /contacts/:contactId/notes`, `GET /locations/:locationId/customFields`. Payment status is also rebuilt from Stripe PaymentIntent search on metadata `job_id`, `jobId`, or `appointment_id`.

The tech sends an invoice or estimate only by pressing Send. The PDF is filed first, then `POST /conversations/messages` sends SMS from `+14704704078` and, if the contact has an email, email from `support@expressairsolutions.com`. Scope: `conversations/message.write`. The message id and status are saved on the job. A Mister Brush or DND contact is blocked until the tech types `SEND`. A second send needs an explicit resend confirm. Nothing is sent automatically.

Manual write check, not run by `npm test`:

```bash
HIGHLEVEL_SEND=1 npm run highlevel:write-test
HIGHLEVEL_SEND=1 npm run highlevel:write-test -- --allow-send
```

The script writes only to one contact whose name starts with `TEST`. `--allow-send` is required before it sends SMS or email, and only to that TEST contact.

Do not put passwords, tokens, or connection strings in the repo, a screenshot, or a chat.

## Sign-in

The welcome list is a sample switch. It is not a lock. Live sign-in is Google. This app does not keep a password for a Google account.

Roles:

- A technician sees only their jobs. They cannot confirm Zelle, change prices, or see another technician’s pay rate.
- A dispatcher sees the board, routes, and customer search. A dispatcher cannot open money.
- Office sees every job. Office cannot add or remove Google users.
- The owner can do the office work, confirm a Zelle deposit, add or remove allowed users, open the audit log, and export jobs, invoices, and payments.

A session lasts 12 hours. The next request after a user is removed is refused.

The audit log records payments, price changes, Zelle confirmations, and login changes. Only the owner can open it.

## Google sign-in

Sign-in is Google. This app does not keep a password for anyone. The sample welcome list stays the default while `SAMPLE_DATA` is on and `AUTH_MODE` is not `google`. Do not set the Google values on the live demo until he asks.

These Render environment variables turn Google sign-in on. Do not put the secret values in the repo, a screenshot, or a chat:

1. `AUTH_MODE=google` — the switch. Leave it unset to keep the sample identity picker, even if the Google client id and secret are already saved.
2. `GOOGLE_CLIENT_ID` — the client id from the Google screen below.
3. `GOOGLE_CLIENT_SECRET` — the client secret from that same screen.
4. `SESSION_SECRET` — a private random string, at least 16 characters. The app uses it to sign the session. The signed session survives a restart when `SESSION_SECRET` is unchanged. Each request is checked against the current allow list.
5. `OWNER_GOOGLE_EMAILS` — the owner’s Google email, or several separated by commas. These emails always sign in as owner. The owner cannot remove them in Settings, so he cannot lock himself out.
6. `GOOGLE_ALLOWED_EMAILS` — optional bootstrap. A comma-separated list of Google emails. An email on this list still needs a role from Settings, `ALLOWED_USERS`, or the HighLevel user list before it can sign in. Owner emails do not need to be repeated here.
7. `ALLOWED_USERS` — optional JSON fallback for the allowed-user list. Used when HighLevel has not saved the list yet. Example: `[{"email":"tech@example.com","role":"technician","name":"Pat Lee","commissionRate":0.3,"active":true}]`.
8. `DISPATCHER_GOOGLE_EMAIL` — optional. Naomi’s Google email, once it is known. Leave it blank until then. The owner can also add that email in Settings as Dispatcher. Do not invent an email.
9. `APP_BASE_URL` — leave unset on the current Render host. The callback is then `https://eas-field-app.onrender.com/api/auth/google/callback`.

The callback path this app uses is `/api/auth/google/callback`, not `/auth/google/callback`. On the current demo host the full callback is `https://eas-field-app.onrender.com/api/auth/google/callback`.

To test real Google sign-in on the demo service while sample data stays on, set `SAMPLE_DATA` on (or leave it unset), and set `AUTH_MODE=google` plus the Google client id, client secret, session secret, and owner email. The sample jobs stay. The identity picker turns off, and each person signs in with Google.

The durable user list is one HighLevel location custom value named `EAS allowed users`. That is the simplest store that survives a free Render restart: there is no database, and the free disk is wiped. When sample data is off and `HIGHLEVEL_TOKEN` plus `HIGHLEVEL_LOCATION_ID` are set, Settings writes that custom value after each add or remove. This write stores the user list only. It does not text or email a customer, and it does not need `HIGHLEVEL_SEND=1`. The HighLevel token needs permission to read and write location custom values. If HighLevel is not connected, or the write fails, Settings shows the `ALLOWED_USERS` JSON. Paste that JSON into the Render environment variable `ALLOWED_USERS` before the next restart. On startup the app reads the HighLevel custom value when it exists, and otherwise reads `ALLOWED_USERS`.

The owner adds and removes users in Settings: email and role. A technician also gets a name, a commission (30% unless the owner changes it), and an optional home address. Roles are Technician, Dispatcher, and Owner. A Google account that is not on the list sees “Your account isn't set up yet — ask the office”. Removing a user ends that session. The next request is checked against the current list, so the removed person has to sign in again and is refused.

The owner sets each technician’s home address on Team, Admin, or when adding the technician in Settings. The app looks that address up once and stores the map point. The home is visible to the owner, the dispatcher, and that technician. Office staff, other technicians, customers, invoices, texts, and the pay page do not get the home address.

A technician types their full name the first time they sign in. After that, each job, payment, photo, invoice, and audit entry keeps that name and the user id. The dispatcher is Naomi. Her Google email stays unset until the owner adds it.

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
10. On the app server, set `AUTH_MODE=google`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, and `OWNER_GOOGLE_EMAILS`. Restart the app. Leave `AUTH_MODE` unset if the sample identity picker should stay on.
11. Sign in as the owner, open **Settings**, and add each person’s Google email with the right role. A person who is not on that list sees “Your account isn't set up yet — ask the office”.
12. Ask one technician to sign in and type their full name. Confirm a job they touch shows that name.

If Google says the app is in testing, add each person’s Google email under the audience’s test users before they try to sign in.

## Office admin, pay, and the price book

Owner and office can open **Admin**. A technician cannot.

Each technician has their own pay method. The office picks one of three:

- a percent of the job total before tips and the card fee
- a percent of the job total after parts and materials
- a flat amount per job type

The default commission rate is 30% for every technician, including a new technician. The office can still change the rate for one technician. Sample technicians Marcus, Alicia, and Devin are set to 30%.

Commission base is the job subtotal of services after discounts. Tips, card surcharge, sales tax, and refunds are excluded, and a refunded service amount reduces the base. The office sets the rate for each technician. Commission is rounded to the cent once per job. Tips go 100% to the technician.

Cash collected is held by the technician. The pay week runs Monday through Sunday. That week’s tech payout net = commission + tips on card, Tap to Pay, and Zelle − cash still held for that week. The payout day is `payoutWeekday` in Settings, and the default is Monday. A week that ends on Sunday is paid out the following Monday. Cash tips stay with the technician, so they are shown and neither added nor subtracted. A positive net means the business owes the technician. A negative net means the technician owes the business. The owner can record cash handed in, in full or in part, against that pay week and its payout date, and that reduces cash held for the week.

Mister Brush’s partner split stays settled on Sunday. That Sunday settlement is for the office only and is never shown to technicians.

Mister Brush jobs keep the existing office split, separate from tech commission. The partner share is that payment’s collected amount times the Mister Brush split, rounded to the cent. Commission is then the rate times the payment amount after the materials share and that partner share. That Mister Brush commission math is unchanged.

Parts and materials come from a price-book category named `Add-ons/Materials`, or from a checkbox the office sets on that job line. Tips go 100% to the technician. The older house and split choices stay in the saved data so a later change can use them, and they are not shown on Admin. Service areas are ZIP codes only. The office can paste a list of ZIPs onto a technician, and can move a ZIP from one technician to another. That move is kept in the ZIP history. A new job suggests the technician whose ZIPs include the customer ZIP. The office can pick someone else. Each pay change is logged with the effective date. A job that was already completed keeps the pay rule from the day it was done.

A technician can open Money and see only their own pay summary, including how each commission amount was calculated. Technicians are paid on commission and tips only. The app has no clock in, clock out, timesheet, or hours report. Old time entries in a saved file are ignored.

The price book has a category, item, unit, price, active flag, and sort order. Owner and office edit it. A new job starts from the current book. A technician can add a custom line, or change a price or quantity, on that job only. The standard book does not change. The office sees a “changed from standard” flag on those lines.

The sample items are labeled sample. When the real list is ready, import a CSV with the columns `category`, `item`, `unit`, `recommended_price`. Importing updates the book. Jobs already booked keep the prices they already have.

## Google review button

The worker app shows one **Send review request** button. There is no channel picker and no editable message. The text is `Hi {First}, thank you for choosing Express Air Solutions! If you were happy with our work, would you leave us a quick Google review? https://g.page/r/CT6yCU38fsPUEAI/review It really helps our small business.` Email uses the subject `How did we do?` and the same message. A valid phone gets the text from +14704704078. An email gets the message from `support@expressairsolutions.com`. Both are sent when both exist. Sending uses the guarded HighLevel path: sample data off and `HIGHLEVEL_SEND=1`. After a send, the button shows `Review request sent ✓` and the channels used, and a second tap does not send again. Mister Brush jobs, contacts tagged `mister brush`, and contacts with DND on are skipped on the server. The technician screen hides the button and does not name that arrangement. The office still sees `Not sent (Mister Brush/DND)`. The customer receipt can still open the Google review page.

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

Live charges stay off until `LIVE_PAYMENTS=1`. Without that flag, live keys (`sk_live_`, `rk_live_`, `pk_live_`) are refused exactly as before, and a live webhook event does not mark a job paid. With `LIVE_PAYMENTS=1`, those live keys are accepted, and the webhook accepts the live signing secret in `STRIPE_WEBHOOK_SECRET`. Test keys keep working when the flag is off. Do not set live keys until he approves live charges.

| Connection | Now | Still needs his approval |
| --- | --- | --- |
| Card | Test result on the customer pay link. 4242 succeeds, 4000 declines. A full card number is rejected. The customer signs first, then chooses credit, debit, or prepaid. The credit-card fee is shown before they confirm. | `STRIPE_SECRET_KEY` (`sk_test_` or `rk_test_`) and `STRIPE_PUBLISHABLE_KEY` (`pk_test_`). Live keys (`sk_live_`, `rk_live_`, `pk_live_`) are refused. |
| Apple Pay | The pay page shows Pay with Apple Pay / Google Pay first. With Stripe keys, that is the Express Checkout Element. A credit card underneath is surcharged while `SURCHARGE_WALLETS` is on. Debit and prepaid wallets are not. | The same two test keys, with Apple Pay turned on in that Stripe test account. |
| Google Pay | Same express button. Funding comes from the card underneath. | The same two test keys, with Google Pay turned on in that Stripe test account. |
| Payment link | On the tech Take payment screen, Tap to Pay is the biggest button, then Send payment link. That button texts `https://<this site>/pay/<id>` after the estimate is signed, or emails the same link when the customer has no phone. The text is three lines: `Hi {FirstName}, thanks for choosing Express Air Solutions! Your total is $478.00. Pay by card, Apple Pay, Google Pay or Affirm/Klarna here: {url}` then `Prefer Zelle? Send to {Zelle tag} ({Zelle payee}) and put {EAS code} in the memo.` then `Questions? Call (470) 470-4078.` The tag and payee come from the Zelle settings. A missing first name uses `Hi there,`. The customer needs no account. The amount and the express button are at the top. Card and the other methods are below. After a card, Apple Pay, or Google Pay payment, the webhook marks the job paid and the job screen shows Send invoice with photos. | With both test keys, the pay page uses the Stripe Express Checkout Element and the Payment Element. Every payment is one-time. The card is not saved, Stripe Link is off, and ACH, crypto, and Cash App Pay are excluded. |
| Zelle | The pay page keeps Zelle on this site. A collapsed Pay with Zelle instead section shows the QR, tag `expressairsolutions`, payee CROWDER AIR SOLUTIONS LLC, the exact amount, and the job code as the memo, with copy buttons. No outside Zelle link. No surcharge. The pay page shows numbered steps, then the QR, with copy buttons for the tag, amount, and memo. The tech Take payment screen shows the large QR, the tag, payee, amount, and memo for the customer to read, and Send Zelle. The tech view has no copy buttons. Send Zelle texts those steps from (470) 470-4078 and attaches `/zelle-qr.png`, or emails them with the QR inline when there is no phone. The tech then sees “Zelle sent, waiting for the office to confirm.” Only the owner or office can confirm the deposit. After that confirmation, the customer is texted that the Zelle was received, or emailed when there is no phone, and the job shows Send invoice and photos. The job is not treated as paid, and that prompt does not appear, until the office confirms. | No processor. |
| Tap to Pay | Tap to Pay charges the plain job price with no surcharge. The tap screen copies the description, shows Copy description, the amount in large numbers, and Open Stripe Terminal. The tech types that amount on Terminal’s keypad. When the tech comes back, the screen shows Paid ✓ or Waiting for payment…. The office can use It’s paid. Text pay link instead stays available. The sign-before-pay gate still applies. | Stripe Terminal by default. Set `STRIPE_TERMINAL_IOS_URL` after the iPhone test. |

The credit card surcharge is off until `SURCHARGE_ENABLED` is `true`, and it stays off before `SURCHARGE_START_DATE` (default `2027-01-26`). When both allow it, each credit-card payment is `floor-to-cent of min(3% of the amount, 2.9% of the amount + $0.30)`. The same rate applies to every card network. Tap to Pay always charges the plain job price. Debit, prepaid, Affirm, Klarna, and Zelle never get a surcharge. `SURCHARGE_WALLETS` defaults on, so Apple Pay, Google Pay, and Amazon Pay use the funding type of the card underneath. The draft wording in `shared/surchargeCopy.ts` stays marked DRAFT. It shows on the pay page, the receipt, and the invoice only when `SURCHARGE_ENABLED` is on, the start date has passed, and `DISCLOSURE_APPROVED` is on. Before card entry, the pay page shows the draft notice. After a US credit card is entered, the customer sees the exact surcharge, the total with surcharge, and the buttons Pay and Choose another payment method. Debit, prepaid, and non-US cards show that no surcharge applies. A refund returns the surcharge in proportion to the amount refunded. The CRM note still records the surcharge amount.

With Stripe test keys, the pay page collects the payment method first, checks `card.funding` on the server, and adds the fee only when funding is `credit`. The charged surcharge is the lowest of our processing cost, 3% of the job, and Stripe’s `maximum_amount` for that card. If Stripe’s maximum is lower, the PaymentIntent and the quote are lowered to that maximum. If the maximum is 0 or the card cannot be surcharged, no fee is added and the payment still goes through. The customer sees that fee before confirming. Estimates and pay links at or over the pay-over-time amount show “Pay over time available.” The default is $500, and office Settings can change it. A payment that is still processing does not create an invoice until it succeeds.

Stripe test mode on Render needs these environment variables. Do not put the values in the repo:

1. `STRIPE_SECRET_KEY` — a test secret (`sk_test_` or `rk_test_`).
2. `STRIPE_PUBLISHABLE_KEY` — the matching test publishable key (`pk_test_`).
3. `STRIPE_WEBHOOK_SECRET` — the signing secret for the webhook.
4. `APP_BASE_URL` — the https site address, with no path. Payment for Stripe returns to `/tap/return` on that address.
5. `SURCHARGE_ENABLED` — leave unset or `false` until 30 days after written notice to Stripe. `true` turns the credit card surcharge on only on or after `SURCHARGE_START_DATE`.
6. `SURCHARGE_START_DATE` — optional. Default `2027-01-26`.
7. `SURCHARGE_WALLETS` — optional. Default on. Set `off` to skip the surcharge on Apple Pay, Google Pay, and Amazon Pay.
8. `DISCLOSURE_APPROVED` — optional. Default off. Draft surcharge wording stays hidden until this is on, and only then if the surcharge itself is on and the start date has passed.
9. `ONLINE_CARD_FEE_PERCENT` and `ONLINE_CARD_FEE_FIXED` — the charged formula uses 2.9% + $0.30, floored to the cent, and never more than 3%.
10. Tap to Pay does not add a surcharge.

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

Cash is accepted. Checks are not accepted. The tech Take payment screen offers Cash after Tap to Pay, Send payment link, and Zelle, and only after the estimate is signed. Cash has no surcharge. The pay-link text and the customer pay page do not mention cash. After cash is confirmed, the job shows Paid — cash (held by the technician), the signed invoice uses method Cash, and the customer receipt is sent only when sample data is off and `HIGHLEVEL_SEND=1`. Mister Brush jobs and do-not-disturb contacts skip that receipt. Mister Brush jobs stay do-not-disturb: no customer text, email, or review request.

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
5. `HL_PULL_INTERVAL_SECONDS` — optional. How often the HighLevel pull runs while the server is awake. The default is 120. Pulls do not overlap, and a 429 backs off before the next try. When an office user opens the app or taps Refresh, the app pulls again if the last pull was at least 60 seconds ago. That covers a free Render instance that slept and did not run the timer.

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
