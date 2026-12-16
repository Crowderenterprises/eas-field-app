export type TapRequest = {
  amountCents: number
  tipCents: number
  jobId: string
}

export type TapSimulation = 'succeeded' | 'declined'

export type TapCollectResult = {
  ok: boolean
  brand: string
  last4: string
}

/**
 * The screen talks to this driver, not to a card reader.
 * The demo returns the mock driver. A Capacitor build can return
 * StripeTerminalTapToPayDriver when the native bridge is present.
 */
export interface TapToPayDriver {
  readonly mode: 'mock' | 'stripe_terminal'
  prepare(input: TapRequest): Promise<void>
  collect(simulation: TapSimulation): Promise<TapCollectResult>
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

class MockTapToPayDriver implements TapToPayDriver {
  readonly mode = 'mock' as const
  async prepare(): Promise<void> {
    await wait(150)
  }
  async collect(simulation: TapSimulation): Promise<TapCollectResult> {
    await wait(800)
    if (simulation === 'declined') return { ok: false, brand: '', last4: '' }
    return { ok: true, brand: 'Visa', last4: '4242' }
  }
}

export function getTapToPayDriver(): TapToPayDriver {
  return new MockTapToPayDriver()
}
