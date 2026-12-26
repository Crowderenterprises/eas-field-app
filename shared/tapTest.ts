export const STRIPE_TERMINAL_APP_STORE = 'https://apps.apple.com/us/app/stripe-terminal/id6785687390'

export type TapTestOption = {
  id: string
  label: string
  href: string
  note: string
}

/** Candidate open links for the Stripe Terminal iPhone app. None of the custom schemes is verified. */
export const TAP_TEST_OPTIONS: TapTestOption[] = [
  {
    id: 'option-1',
    label: 'Option 1',
    href: 'stripe://',
    note: 'A community post lists stripe:// for the Stripe Dashboard app. Stripe docs use stripe://settings/ on Terminal readers, not on the iPhone Terminal app.',
  },
  {
    id: 'option-2',
    label: 'Option 2',
    href: 'stripe://settings/',
    note: 'Stripe documents stripe://settings/ for Terminal reader devices on Android. It is not documented for the iPhone Terminal app.',
  },
  {
    id: 'option-3',
    label: 'Option 3',
    href: 'stripeterminal://',
    note: 'No Stripe doc, GitHub file, or community post found for this scheme. Included so it can be tried on the phone.',
  },
  {
    id: 'option-4',
    label: 'Option 4',
    href: 'stripe-terminal://',
    note: 'No Stripe doc, GitHub file, or community post found for this scheme. Included so it can be tried on the phone.',
  },
  {
    id: 'option-5',
    label: 'Option 5',
    href: 'terminal-app://',
    note: 'No Stripe doc, GitHub file, or community post found for this scheme. Included so it can be tried on the phone.',
  },
  {
    id: 'option-6',
    label: 'Option 6',
    href: 'standalonepos://',
    note: 'The iPhone app bundle id is com.stripe.standalonepos.ios. No source confirmed standalonepos:// as a URL scheme.',
  },
  {
    id: 'option-7',
    label: 'Option 7',
    href: 'com.stripe.standalonepos.ios://',
    note: 'Built from the confirmed bundle id com.stripe.standalonepos.ios. No source confirmed this as a URL scheme.',
  },
  {
    id: 'app-store',
    label: 'App Store',
    href: STRIPE_TERMINAL_APP_STORE,
    note: 'App Store fallback. When Stripe Terminal is installed, this page shows an Open button.',
  },
]

export function tapTestOption(id: string): TapTestOption | null {
  return TAP_TEST_OPTIONS.find((option) => option.id === id) ?? null
}
