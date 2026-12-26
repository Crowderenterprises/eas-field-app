export const BRAND = {
  name: 'Express Air Solutions',
  legalName: 'Crowder Air Solutions LLC',
  phone: '(470) 470-4078',
  email: 'support@expressairsolutions.com',
  tagline: 'CLEANER AIR. FASTER SERVICE.',
  shortName: 'Express Air',
  homeScreen: 'EAS Tech',
  owner: 'Mr. Crowder',
} as const

export const PAYMENT_POLICY = 'More ways to pay at checkout, including pay over time with Klarna or Affirm. Zelle stays available. Checks are not accepted.'

export const REVIEW_URL = 'https://g.page/r/CT6yCU38fsPUEAI/review'

export const ZELLE = {
  name: 'CROWDER AIR SOLUTIONS LLC',
  tag: 'expressairsolutions',
  memo: 'The office marks this paid only after the deposit shows in the bank.',
} as const

const PLACEHOLDER_ZELLE_PHONE = '4704704078'

function staleZelleContact(contact: string): boolean {
  const value = contact.trim()
  if (!value || value.includes('@')) return true
  return value.replace(/\D/g, '').includes(PLACEHOLDER_ZELLE_PHONE)
}

function staleZelleMemo(memo: string): boolean {
  return /placeholder|not a live zelle|confirm this is the zelle id/i.test(memo)
}

/** Replace the old placeholder phone, any email, and the fake-QR note. A custom tag is kept. */
export function normalizeZelleSettings<T extends { zelleName: string; zelleContact: string; zelleMemo: string }>(settings: T): boolean {
  const name = settings.zelleName.trim()
  const contact = settings.zelleContact.trim()
  const nextName = !name || name === BRAND.legalName ? ZELLE.name : name
  const nextContact = staleZelleContact(contact) ? ZELLE.tag : contact
  const nextMemo = !settings.zelleMemo.trim() || staleZelleMemo(settings.zelleMemo) ? ZELLE.memo : settings.zelleMemo
  const changed = nextName !== settings.zelleName || nextContact !== settings.zelleContact || nextMemo !== settings.zelleMemo
  settings.zelleName = nextName
  settings.zelleContact = nextContact
  settings.zelleMemo = nextMemo
  return changed
}

export const PHOTO_LABELS = ['Equipment', 'Vents', 'Coil', 'Chimney', 'Dryer vent', 'Finished'] as const
