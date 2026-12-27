# Express Air Tech

Field app demo for Express Air Solutions (Crowder Air Solutions LLC). Sample Atlanta jobs only. Nothing here charges a card, sends a text, or emails a customer.

## Run

```bash
npm ci
npm test
npm run build
npm start
```

Open http://localhost:3000. Pick Office or a technician on the welcome screen. A technician sees only their own jobs, route, customers, estimates, payments, and pay. The office can switch between technicians and see every route. The sample week stays centered on today (America/New_York).

`npm run dev` runs the API and Vite together. Vite is on port 5173 and proxies `/api`.

## What is real

- The sample demo stores jobs in `data/store.json`. With `SAMPLE_DATA=off`, jobs are read from HighLevel and kept in memory. `DATABASE_URL` is optional.
- Pay-link QR codes are real codes for this app's `/pay/:token` page.
- The Zelle QR is the business code for Crowder Air Solutions LLC. The tag is `expressairsolutions`. The customer pay page shows that QR on this site. The customer pay page shows numbered Zelle steps, then the QR code, with copy buttons. The tech Zelle view shows the large QR and the tag, payee, amount, and memo, with no copy buttons. Send Zelle texts those steps and attaches the QR, or emails them when there is no phone. A tech can mark a Zelle as pending when the customer says they sent it, and then sees “Zelle sent, waiting for the office to confirm.” Only the office can confirm the deposit. After the office confirms, the customer is texted that the Zelle was received, or emailed when there is no phone. The job is not paid, and the Send invoice and photos prompt does not appear, until that confirmation.
- Today's jobs sit above the week view. A scheduled job shows On my way and Directions. On my way texts the customer only when sample data is off, `HIGHLEVEL_SEND=1`, and the job has a CRM contact and a phone. Otherwise the job says Not texted. Start job records the start time and sets the job to In progress. Before Start job, the job screen shows no items, no Add item, and no Estimate. After Start job, the tech sees Before photos and the Estimate with the items and Add item. Signing, after photos, and payment follow. Directions opens Apple Maps on iPhone and Google Maps on Android. Google, Apple, and Waze are also offered, in that order.
- A job has before photos and after photos. There is no job checklist.
- Technicians are paid on commission and tips only. There is no clock in, clock out, timesheet, or hours report. Money shows each technician’s commission and tips. The pay week runs Monday through Sunday, and that week is paid out the following Monday unless Settings changes the payout day. Mister Brush’s partner split stays on Sunday and is not shown to technicians.

## What is a placeholder

- A technician can add or edit items only after Start job, including mid-job and after close for an upsell. The office can still see the planned items before the job starts. Before signing, that changes the estimate. After signing, it creates a change order the customer signs on the phone or from `/change-order/:token`.
- Estimates, change orders, and invoices use the same PDF layout as the estimates app, including the logo, line items, totals, signature, and before and after photo pages. Send estimate creates the estimate on estimates.expressairsolutions.com and texts that signing link when `EAS_ESTIMATES_API_KEY` is set, sample data is off, and `HIGHLEVEL_SEND=1`. The customer signs there. The job unlocks for payment when that site reports the signature, or when the signed webhook arrives. An on-site signature stays available when the customer is standing there. If the estimates key is missing, nothing is sent.
- The tech Take payment screen shows Tap to Pay first, then Send payment link, then smaller Zelle buttons. Send payment link texts the pay link, or emails it when there is no phone. The customer pay page is `/pay/:token` on this site. No login. The amount and Pay with Apple Pay / Google Pay come first. Card, Affirm, Klarna, and Amazon Pay follow. Every payment is one-time. The page does not offer to save a card, and Stripe Link is off. Zelle stays in a collapsed section on the same page. Payment stays locked until the estimate is signed. The credit card surcharge stays off until `SURCHARGE_ENABLED` is on and the date is on or after `SURCHARGE_START_DATE` (`2027-01-26`). The draft wording is in `shared/surchargeCopy.ts` and stays hidden unless `DISCLOSURE_APPROVED` is on. A card starting with `4242` succeeds. One starting with `4000` declines. No full card number is stored. A live Stripe key is refused unless `LIVE_PAYMENTS=1`.
- Send review request is one button. It texts, emails, or does both from the CRM contact, and it stays off in the sample demo. The technician screen hides that button for do-not-disturb customers. The office still sees why a review request was skipped.
- Text and email only show a preview, then the app records that a demo message was "sent." The pay-link text greets the customer by first name, or Hi there when the name is missing, states the total with a dollar sign and two decimals, includes the pay link, and gives the Zelle tag, payee, and EAS memo code.
- Today's jobs and the Route page show an interactive map of the day's stops. Pins are numbered in appointment order. The route starts at the technician's location when the phone allows it, and otherwise at the first job. The driving line, total time, and each leg come from the free OSRM demo server. If that lookup fails, the map still shows the pins and a straight line between them. Sample jobs use metro-Atlanta addresses with stored coordinates. The map uses CARTO Positron in light mode and CARTO Dark Matter in dark mode, with OpenStreetMap and CARTO credits on the map. The route page and the job directions offer Google, Apple, and Waze. Waze uses the stop coordinates when they are known.
- HighLevel, Google Calendar, and Stripe adapters return "not configured" until the approvals in `GO-LIVE.md`. Nothing in this build charges a card or writes to the live CRM.
- Tap to Pay defaults to the Stripe Terminal app. The tap screen shows the amount in large numbers, copies a description with the job code, customer name, services, and date, and shows Copy description and Open Stripe Terminal. Terminal’s amount screen is a keypad, so the tech types the amount shown above. The hint is: In Terminal: type the amount shown above, paste into Description, then Charge. `STRIPE_TERMINAL_IOS_URL` sets the iPhone open link. The Stripe Dashboard app is the fallback. Payment for Stripe stays available when `TAP_APP=payment_for_stripe`. The practice tap stays on the phone.
- Light mode is the sample look. Dark mode is in the header, and each person on a shared phone keeps their own choice.

Business contact shown to customers: (470) 470-4078 and support@expressairsolutions.com.

What still has to be approved before a real launch — sign-in, Postgres, payments, and HighLevel — is listed in `GO-LIVE.md`. The sample welcome screen stays the way to open this demo.
