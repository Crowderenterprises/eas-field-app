# Express Air Tech

Field app demo for Express Air Solutions (Crowder Air Solutions LLC). Sample Atlanta jobs only. Nothing here charges a card, sends a text, or emails a customer.

## Run

```bash
npm ci
npm test
npm run build
npm start
```

Open http://localhost:3000. Pick Office or a technician on the welcome screen. The sample week stays centered on today (America/New_York).

`npm run dev` runs the API and Vite together. Vite is on port 5173 and proxies `/api`.

## What is real

- The sample demo stores jobs in `data/store.json`. With `SAMPLE_DATA=off`, jobs are read from HighLevel and kept in memory. `DATABASE_URL` is optional.
- Pay-link QR codes are real codes for this app's `/pay/:token` page.
- The Zelle QR is the business code for Crowder Air Solutions LLC. The tag is `expressairsolutions`. The customer pay page shows that QR on this site. A tech can mark a Zelle as pending when the customer says they sent it, and then sees “Waiting for the office to confirm the Zelle.” Only the office can confirm the deposit. The job is not paid, and the send-invoice prompt does not appear, until that confirmation.
- Directions open Google Maps, Apple Maps, or Waze in the person's own browser.

## What is a placeholder

- Add or edit items is on every job. Before signing, it changes the estimate. After signing, it creates a change order the customer signs on the phone or from `/change-order/:token`.
- The customer pay page is `/pay/:token` on this site. No login. The amount and Pay with Apple Pay / Google Pay come first. Card and the other methods follow. Zelle stays in a collapsed section on the same page. Payment stays locked until the estimate is signed. The credit card surcharge stays off until `SURCHARGE_ENABLED` is on and the date is on or after `SURCHARGE_START_DATE` (`2027-01-26`). The draft wording is in `shared/surchargeCopy.ts` and stays hidden unless `DISCLOSURE_APPROVED` is on. A card starting with `4242` succeeds. One starting with `4000` declines. No full card number is stored. A live Stripe key is refused unless `LIVE_PAYMENTS=1`.
- Text and email only show a preview, then the app records that a demo message was "sent." The pay-link text greets the customer by first name, or Hi there when the name is missing, states the total with a dollar sign and two decimals, includes the pay link, and gives the Zelle tag, payee, and EAS memo code.
- The route map is a sketch of the day's stops, not live traffic.
- HighLevel, Google Calendar, and Stripe adapters return "not configured" until the approvals in `GO-LIVE.md`. Nothing in this build charges a card or writes to the live CRM.
- Tap to Pay defaults to the Stripe Terminal app. The tap screen shows the amount in large numbers, copies a description with the job code, customer name, services, and date, and shows Copy description and Open Stripe Terminal. Terminal’s amount screen is a keypad, so the tech types the amount shown above. The hint is: In Terminal: type the amount shown above, paste into Description, then Charge. `STRIPE_TERMINAL_IOS_URL` sets the iPhone open link. The Stripe Dashboard app is the fallback. Payment for Stripe stays available when `TAP_APP=payment_for_stripe`. The practice tap stays on the phone.
- Light mode is the sample look. Dark mode is in the header, and each person on a shared phone keeps their own choice.

Business contact shown to customers: (470) 470-4078 and support@expressairsolutions.com.

What still has to be approved before a real launch — sign-in, Postgres, payments, and HighLevel — is listed in `GO-LIVE.md`. The sample welcome screen stays the way to open this demo.
