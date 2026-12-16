import type { TapCollectResult, TapRequest, TapSimulation, TapToPayDriver } from './tapToPay.ts'

/**
 * Not used by the demo. This is the seam for a later native wrapper.
 *
 * Planned path:
 * 1. Wrap this web app with Capacitor (or another native shell).
 * 2. Add the Stripe Terminal iOS SDK and Android SDK, or the Terminal
 *    React Native SDK inside that shell.
 * 3. On iPhone, add Apple's Tap to Pay entitlement
 *    com.apple.developer.proximity-reader.payment.acceptance
 *    and show Apple's required "How to tap" education screen.
 * 4. The app server mints a Stripe Terminal connection token with the
 *    merchant's Stripe secret key. That call belongs on the server,
 *    never in this file. See server/adapters.ts stripeTerminal.connectionToken.
 * 5. Replace getTapToPayDriver() so it returns this class only when
 *    the native bridge exists. Until then the mock driver is used and
 *    no card data is read.
 */
export class StripeTerminalTapToPayDriver implements TapToPayDriver {
  readonly mode = 'stripe_terminal' as const

  async prepare(input: TapRequest): Promise<void> {
    void input
    throw new Error('Stripe Terminal is not connected. This demo uses a practice tap.')
  }

  async collect(simulation: TapSimulation): Promise<TapCollectResult> {
    void simulation
    throw new Error('Stripe Terminal is not connected. This demo uses a practice tap.')
  }
}
