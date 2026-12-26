import { useEffect, useRef, useState } from 'react'
import { surchargeConfirmText } from '../shared/billing.ts'
import { money, round2 } from '../shared/format.ts'
import { EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES, STRIPE_PAYMENT_METHOD_ORDER } from '../shared/payMethods.ts'
import { post } from './api.ts'

type PayView = {
  balance: number
  surchargePercent?: number
}

type Quote = {
  paymentIntentId: string
  clientSecret: string
  funding: string
  method: string
  surcharge: number
  surchargePercent: number
  tip: number
  balance: number
  total: number
}

type StripeElements = {
  submit: () => Promise<{ error?: { message?: string } }>
  create: (kind: 'payment', options?: { paymentMethodOrder?: string[]; excludedPaymentMethodTypes?: string[] }) => { mount: (node: HTMLElement) => void; unmount: () => void }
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
  const stripeRef = useRef<StripeLike | null>(null)
  const elementsRef = useRef<StripeElements | null>(null)
  const [ready, setReady] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [quote, setQuote] = useState<Quote | null>(null)
  const [tokenId, setTokenId] = useState('')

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
      const payment = elements.create('payment', {
        paymentMethodOrder: [...STRIPE_PAYMENT_METHOD_ORDER],
      })
      payment.mount(mountRef.current)
      stripeRef.current = stripe
      elementsRef.current = elements
      setReady(true)
      return () => payment.unmount()
    }).catch((err: Error) => {
      if (!cancel) setError(err.message)
    })
    return () => { cancel = true }
  }, [publishableKey, tip, view.balance])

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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not confirm that payment.')
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="card stack" data-testid="stripe-element">
      <strong>Stripe test checkout</strong>
      <p className="small muted">Pay over time with Affirm or Klarna. The credit-card fee is shown after the card type is known, and before you confirm.</p>
      <div ref={mountRef} />
      {!quote && (
        <button className="btn" type="button" data-testid="stripe-review" disabled={!ready || pending} onClick={() => void review()}>
          Review total
        </button>
      )}
      {quote && (
        <>
          <div className="between"><span>Job amount</span><span className="money">{money(quote.balance)}</span></div>
          {quote.surcharge > 0 && (
            <div className="between" data-testid="card-surcharge"><span>{surchargeConfirmText(quote.surcharge, quote.surchargePercent)}</span><span className="money">{money(quote.surcharge)}</span></div>
          )}
          <div className="between"><span>Tip</span><span className="money">{money(quote.tip)}</span></div>
          <div className="between"><strong>Total to pay</strong><strong className="money">{money(quote.total)}</strong></div>
          <p className="small muted">
            {quote.funding === 'credit'
              ? 'This fee applies to the credit card only. You can go back and choose another way to pay.'
              : 'No card fee on this payment method.'}
          </p>
          <button className="btn" type="button" data-testid="stripe-confirm" disabled={pending} onClick={() => void confirm()}>Confirm payment</button>
          <button className="btn secondary" type="button" disabled={pending} onClick={() => setQuote(null)}>Choose another way to pay</button>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  )
}
