/**
 * Estimate/Invoice terms shown on field-app estimates, invoices and change orders.
 *
 * v6 (short terms, approved December 29, 2026) is shown on new and unsigned documents and on
 * documents signed under v6. Documents signed before v6 keep the earlier terms, kept here word for word.
 */

export type Term = { title: string; body: string; strong?: boolean }
export type TermsVersion = 'v6' | 'legacy'

export const TERMS_V6_VERSION: TermsVersion = 'v6'

export const TERMS_V6: Term[] = [
  {
    title: "Scope and changes",
    body: "Valid 30 days; covers only listed work and prices, excluding unlisted work. Changes or extra charges require prior approval by signature, saved text, or email.",
  },
  {
    title: "Access and photos",
    body: "Provide safe access, secure pets, clear work areas, and disclose leaks, damage, hazards, or sensitivities. We keep before/after photos and camera images in your job record.",
  },
  {
    title: "Cleaning and inspection",
    body: "Duct cleaning removes accessible dust, though some may remain or return; cameras show only reachable areas. Disinfection/sanitation follows EPA product labels and re-entry instructions; no health or mold-elimination claims are made.",
  },
  {
    title: "UV, dryer vents, chimneys",
    body: "UV installation may need a small sealed opening; never look at a lit UV light. Dryer vent cleaning and chimney sweeps/listed repairs cover accessible areas only; fire prevention and code compliance aren't guaranteed.",
  },
  {
    title: "Payment",
    body: "Due upon completion unless this estimate says otherwise; deposit only if shown. Accepted: credit/debit cards, Apple Pay, Google Pay, Klarna, Affirm, Amazon Pay, Zelle (tag: expressairsolutions), cash.",
  },
  {
    title: "Credit card surcharge",
    body: "Credit cards online or by Tap to Pay: 3% surcharge, shown before payment, capped at our cost and legal limits. No surcharge on debit, prepaid cards, Zelle, or cash.",
  },
  {
    title: "Cancellation",
    body: "Cancel or reschedule free with notice by email, mail, or delivery. For covered in-home sales, email support@expressairsolutions.com within 3 business days to cancel free; mail or delivery also works.",
  },
  {
    title: "Warranty",
    body: "Except as required by law, no company workmanship warranty; equipment/parts (e.g., UV lights) carry only the manufacturer's warranty. Contact us within 7 days about any issue so we can review it first.",
  },
  {
    title: "Liability",
    body: "We're not liable for pre-existing conditions, except damage we cause or worsen. As allowed by law, liability is capped at the job price, excluding indirect losses; exceptions are gross negligence, intentional misconduct, and legally non-excludable liability.",
    strong: true,
  },
  {
    title: "Disputes and agreement",
    body: "Contact Express Air Solutions first about disputes: support@expressairsolutions.com or (470) 470-4078. Your legal rights remain; this document, these terms, and approved changes are our agreement under Georgia and federal law.",
  },
  {
    title: "E-signature and e-delivery",
    body: "Electronic signing equals a handwritten signature and consents to emailed/texted PDFs of these documents, including cancellation notices. You confirm you can receive and open them; email us to withdraw future consent or get free paper copies.",
  },
]

export const PAYMENT_OPTIONS_V6 = "Payment options: credit/debit cards, Apple Pay, Google Pay, Klarna, Affirm, Amazon Pay, Zelle (tag: expressairsolutions), and cash. Credit card surcharge: see term 6."
export const ACCEPTANCE_V6 = "By signing, I accept this Estimate/Invoice and these terms (v6)."
export const E_DELIVERY_TERM_V6 = 11

// Terms in use before v6. Do not edit.
export const TERMS_LEGACY: Term[] = [
  { title: 'Work and price', body: 'By signing, you authorize the work and price on this Estimate/Invoice. Extra work or charges require your separate written approval (signature, text, or email).' },
  { title: 'Payment', body: 'Due in full on completion, by card in person (Tap to Pay) or Zelle. Zelle: no fee. Credit cards: 3% surcharge, not more than our cost and never over 3%; none on debit or prepaid cards. The surcharge is shown before you pay and on your receipt.' },
  { title: 'Timing', body: 'We usually do the work the same day, or on a later day if you prefer.' },
  { title: 'Photos', body: 'Before/after photos and camera images are kept with your job record as evidence of the work performed.' },
  { title: 'Conditions and liability', body: 'We are not responsible for pre-existing damage or worn equipment. Our liability is limited to the job price, except for gross negligence, willful misconduct, or anything the law does not allow us to limit. We make no health, allergy, or mold-elimination claims or guarantees.', strong: true },
  { title: 'Contact us first', body: 'Please contact us within 7 days at (470) 470-4078 or support@expressairsolutions.com. This does not waive any of your legal or card-issuer rights.' },
  { title: 'E-signature and e-delivery', body: 'By checking the e-delivery box, you agree to sign and receive these documents by email or text as a PDF you confirm you can open. You may withdraw this consent or ask for a paper copy by contacting us.' },
]

export const PAYMENT_OPTIONS_LEGACY = 'Payment options: Zelle – no fee. Debit and prepaid cards – no surcharge (card rules ban surcharging those). Credit card or Tap to Pay credit – a 3% surcharge (never more than our cost); shown before you pay and listed on your receipt.'
export const ACCEPTANCE_LEGACY = 'By signing, I accept this Estimate/Invoice and these terms.'
export const E_DELIVERY_TERM_LEGACY = 7

export type TermsSet = {
  version: TermsVersion
  terms: Term[]
  paymentOptions: string
  acceptance: string
  eDeliveryTerm: number
  /** v6 prints headings inline with the text; legacy keeps the original two-column layout. */
  inlineHeadings: boolean
}

export function termsSet(version: TermsVersion | string | null | undefined): TermsSet {
  if (version === 'legacy') {
    return { version: 'legacy', terms: TERMS_LEGACY, paymentOptions: PAYMENT_OPTIONS_LEGACY, acceptance: ACCEPTANCE_LEGACY, eDeliveryTerm: E_DELIVERY_TERM_LEGACY, inlineHeadings: false }
  }
  return { version: 'v6', terms: TERMS_V6, paymentOptions: PAYMENT_OPTIONS_V6, acceptance: ACCEPTANCE_V6, eDeliveryTerm: E_DELIVERY_TERM_V6, inlineHeadings: true }
}

/**
 * Terms version for a document.
 * - Not signed: v6.
 * - Signed and stamped "v6" when it was signed: v6.
 * - Signed with no stamp (signed before v6): legacy.
 */
export function documentTermsVersion(signed: boolean, stored: string | null | undefined): TermsVersion {
  if (!signed) return 'v6'
  return stored === 'v6' ? 'v6' : 'legacy'
}
