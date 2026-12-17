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

- Jobs, payments, estimates, clock punches, and notes are stored in `data/store.json` on the server.
- Pay-link QR codes are real codes for this app's `/pay/:token` page.
- The Zelle QR is the business code for Crowder Air Solutions LLC. The tag is `expressairsolutions`. The payment stays pending until the office confirms the bank deposit.
- Directions open Google Maps, Apple Maps, or Waze in the person's own browser.

## What is a placeholder

- The customer pay link offers card, Apple Pay, Google Pay, and Zelle. Card, Apple Pay, and Google Pay are test flows until a Stripe test key is added. A card starting with `4242` succeeds. One starting with `4000` declines. No full card number is stored. A live Stripe key is refused.
- Text and email only show a preview, then the app records that a demo message was "sent."
- The route map is a sketch of the day's stops, not live traffic.
- HighLevel, Google Calendar, and Stripe adapters return "not configured" until the approvals in `GO-LIVE.md`. Nothing in this build charges a card or writes to the live CRM.
- Light mode is the sample look. Dark mode is in the header, and each person on a shared phone keeps their own choice.

Business contact shown to customers: (470) 470-4078 and support@expressairsolutions.com.

What still has to be approved before a real launch — sign-in, Postgres, payments, and HighLevel — is listed in `GO-LIVE.md`. The sample welcome screen stays the way to open this demo.
