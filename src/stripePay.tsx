import { useEffect, useRef, useState } from 'react'
import { round2 } from '../shared/format.ts'
import { EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES, EXPRESS_CHECKOUT_WALLETS, PAYMENT_ELEMENT_OPTIONS } from '../shared/payMethods.ts'
import { post } from './api.ts'
import { CreditSurchargeConfirm } from './surchargeNotice.tsx'

type PayView = {
  balance: number
  surchargePercent?: number
  disclosureVisible?: boolean
}

type Quote = {
  paymentIntentId: string
  clientSecret: string
  funding: string
  method: string
  country?: string
  disclosureVisible?: boolean
  surcharge: number
  surchargePercent: number
  tip: number
  balance: number
  total: number
}

type StripeElement = {
  mount: (node: HTMLElement) => void
  unmount: () => void
  on?: (event: string, handler: (payload?: { paymentFailed?: (input?: { reason?: string }) => void; availablePaymentMethods?: Record<string, boolean> | null }) => void) => void
}

type StripeElements = {
  submit: () => Promise<{ error?: { message?: string } }>
  create: (kind: 'payment' | 'expressCheckout', options?: Record<string, unknown>) => StripeElement
}

type StripeLike = {
  elements: (options: Record<string, unknown>) => StripeElements
  createConfirmationToken: (input: { elements: StripeElements }) => Promise<{ confirmationToken?: { id: string }; error?: { message?: string } }>
  handleNextAction: (input: { clientSecret: string }) => Promise<{ error?: { message?: string }; paymentIntent?: { id: string; status: string } }>
}

declare global {
  interface Window {
    Stripe?: (key: string) => StripeLike
  }
}

function loadStripe(): Promise<void> {
  if (window.Stripe) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-stripe-js]')
    if (existing) {
      existing.addEventListener('load', () => resolve())
      existing.addEventListener('error', () => reject(new Error('Stripe.js did not load.')))
      return
    }
    const script = document.createElement('script')
    script.src = 'https://js.stripe.com/v3/'
    script.async = true
    script.dataset.stripeJs = 'true'
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Stripe.js did not load.'))
    document.head.appendChild(script)
  })
}

export function StripePay({
  token,
  publishableKey,
  tip,
  view,
  onPaid,
  onProcessing,
}: {
  token: string
  publishableKey: string
  tip: number
  view: PayView
  onPaid: () => void
  onProcessing: () => void
}) {
  const mountRef = useRef<HTMLDivElement | null>(null)
  const expressRef = useRef<HTMLDivElement | null>(null)
  const stripeRef = useRef<StripeLike | null>(null)
  const elementsRef = useRef<StripeElements | null>(null)
  const expressWait = useRef<{ resolve: () => void; fail: (reason?: string) => void } | null>(null)
  const [ready, setReady] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [quote, setQuote] = useState<Quote | null>(null)
  const [tokenId, setTokenId] = useState('')
  const [wallets, setWallets] = useState<'checking' | 'available' | 'unavailable'>('checking')

  useEffect(() => {
    let cancel = false
    const amount = Math.round(round2(view.balance + tip) * 100)
    loadStripe().then(() => {
      if (cancel || !window.Stripe || !mountRef.current) return
      const stripe = window.Stripe(publishableKey)
      const elements = stripe.elements({
        mode: 'payment',
        amount,
        currency: 'usd',
        excludedPaymentMethodTypes: [...EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES],
      })
      const payment = elements.create('payment', { ...PAYMENT_ELEMENT_OPTIONS })
      payment.mount(mountRef.current)
      let express: StripeElement | null = null
      try {
        express = elements.create('expressCheckout', {
          buttonHeight: 52,
          paymentMethods: { ...EXPRESS_CHECKOUT_WALLETS },
        })
        if (expressRef.current) express.mount(expressRef.current)
        express.on?.('ready', (event) => {
          const methods = event?.availablePaymentMethods
          const available = Boolean(methods && (methods.applePay || methods.googlePay))
          if (!cancel) setWallets(available ? 'available' : 'unavailable')
        })
        express.on?.('confirm', (event) => {
          void (async () => {
            try {
              const submitted = await elements.submit()
              if (submitted.error) throw new Error(submitted.error.message || 'Check the payment details.')
              const created = await stripe.createConfirmationToken({ elements })
              if (created.error || !created.confirmationToken?.id) throw new Error(created.error?.message || 'Stripe did not return the payment method.')
              const next = await post<Quote>(`/api/pay/${token}/intent/quote`, { confirmationTokenId: created.confirmationToken.id, tip })
              setTokenId(created.confirmationToken.id)
              setQuote(next)
              if (next.surcharge > 0) {
                await new Promise<void>((resolve, reject) => {
                  expressWait.current = { resolve, fail: (reason) => reject(new Error(reason || 'Payment canceled.')) }
                })
              }
              const result = await post<{ paid?: boolean; requiresAction?: boolean; clientSecret?: string }>(`/api/pay/${token}/intent/confirm`, {
                paymentIntentId: next.paymentIntentId,
                confirmationTokenId: created.confirmationToken.id,
              })
              if (result.requiresAction && result.clientSecret) {
                const action = await stripe.handleNextAction({ clientSecret: result.clientSecret })
                if (action.error) throw new Error(action.error.message || 'That payment needs another step.')
                const finished = await post<{ paid?: boolean }>(`/api/pay/${token}/intent/finish`, { paymentIntentId: next.paymentIntentId })
                if (finished.paid) onPaid()
                else onProcessing()
              } else if (result.paid) onPaid()
              else onProcessing()
              expressWait.current = null
            } catch (err) {
              event?.paymentFailed?.({ reason: 'fail' })
              setError(err instanceof Error ? err.message : 'Could not finish that wallet payment.')
            }
          })()
        })
      } catch {
        express = null
        if (!cancel) setWallets('unavailable')
      }
      stripeRef.current = stripe
      elementsRef.current = elements
      setReady(true)
      return () => {
        express?.unmount()
        payment.unmount()
      }
    }).catch((err: Error) => {
      if (!cancel) setError(err.message)
    })
    return () => { cancel = true }
  }, [publishableKey, tip, view.balance, token, onPaid, onProcessing])

  async function review() {
    const stripe = stripeRef.current
    const elements = elementsRef.current
    if (!stripe || !elements) return
    setPending(true)
    setError(null)
    try {
      const submitted = await elements.submit()
      if (submitted.error) throw new Error(submitted.error.message || 'Check the payment details.')
      const created = await stripe.createConfirmationToken({ elements })
      if (created.error || !created.confirmationToken?.id) throw new Error(created.error?.message || 'Stripe did not return the payment method.')
      const next = await post<Quote>(`/api/pay/${token}/intent/quote`, { confirmationTokenId: created.confirmationToken.id, tip })
      setTokenId(created.confirmationToken.id)
      setQuote(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not check that payment method.')
    } finally {
      setPending(false)
    }
  }

  async function confirm() {
    if (!quote) return
    setPending(true)
    setError(null)
    try {
      const result = await post<{ paid?: boolean; requiresAction?: boolean; clientSecret?: string; view?: { state?: string } }>(`/api/pay/${token}/intent/confirm`, {
        paymentIntentId: quote.paymentIntentId,
        confirmationTokenId: tokenId,
      })
      if (result.requiresAction && result.clientSecret && stripeRef.current) {
        const next = await stripeRef.current.handleNextAction({ clientSecret: result.clientSecret })
        if (next.error) throw new Error(next.error.message || 'That payment needs another step.')
        const finished = await post<{ paid?: boolean }>(`/api/pay/${token}/intent/finish`, { paymentIntentId: quote.paymentIntentId })
        if (finished.paid) onPaid()
        else onProcessing()
        return
      }
      if (result.paid) onPaid()
      else onProcessing()
      expressWait.current?.resolve()
      expressWait.current = null
    } catch (err) {
      expressWait.current?.fail(err instanceof Error ? err.message : 'Could not confirm that payment.')
      setError(err instanceof Error ? err.message : 'Could not confirm that payment.')
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="stack" data-testid="stripe-element">
      {wallets === 'available' && <p className="pay-express-label">Pay with Apple Pay / Google Pay</p>}
      <div ref={expressRef} data-testid="express-checkout" hidden={wallets === 'unavailable'} />
      <p className="small muted" data-testid="pay-card-fallback">{wallets === 'available' ? 'Or pay with a card. Pay over time with Affirm or Klarna.' : 'Pay with a card. Pay over time with Affirm or Klarna.'}</p>
      <div ref={mountRef} data-testid="payment-element" />
      {!quote && (
        <button className="btn" type="button" data-testid="stripe-review" disabled={!ready || pending} onClick={() => void review()}>
          Review total
        </button>
      )}
      {quote && (
        <CreditSurchargeConfirm
          visible={view.disclosureVisible || quote.disclosureVisible}
          surcharge={quote.surcharge}
          amount={quote.balance + quote.tip}
          total={quote.total}
          funding={quote.funding}
          country={quote.country}
          pending={pending}
          onPay={() => void confirm()}
          onOther={() => { expressWait.current?.fail('Payment canceled.'); expressWait.current = null; setQuote(null) }}
        />
      )}
      {error && <p className="error">{error}</p>}
    </section>
  )
}
