import type { Payment, StoreData } from '../shared/types.ts'
import { livePaymentsOn, stripeKeyKind } from './stripeCheckout.ts'

type Intent = {
  id?: string
  status?: string
  amount?: number
  metadata?: Record<string, string>
  latest_charge?: string
}

function auth(secret: string) {
  return { Authorization: `Bearer ${secret.trim()}`, 'Stripe-Version': '2026-03-25.preview' }
}

async function search(secret: string, query: string, fetchImpl: typeof fetch): Promise<Intent[]> {
  const url = `https://api.stripe.com/v1/payment_intents/search?query=${encodeURIComponent(query)}&limit=20`
  const response = await fetchImpl(url, { headers: auth(secret) })
  if (response.ok) {
    const body = await response.json().catch(() => ({})) as { data?: Intent[] }
    return body.data ?? []
  }
  const listed = await fetchImpl('https://api.stripe.com/v1/payment_intents?limit=100', { headers: auth(secret) })
  if (!listed.ok) return []
  const body = await listed.json().catch(() => ({})) as { data?: Intent[] }
  return (body.data ?? []).filter((intent) => {
    const meta = intent.metadata ?? {}
    return query.includes(meta.job_id || '') || query.includes(meta.jobId || '') || query.includes(meta.appointment_id || '')
  })
}

export async function rebuildPaymentsFromStripe(data: StoreData, env: NodeJS.ProcessEnv, fetchImpl: typeof fetch) {
  const dedicated = env.STRIPE_LIVE_SECRET_KEY?.trim() ?? ''
  const secret = stripeKeyKind(dedicated) === 'live' && livePaymentsOn(env) ? dedicated : (env.STRIPE_SECRET_KEY?.trim() ?? '')
  const kind = stripeKeyKind(secret)
  if (kind !== 'test' && !(kind === 'live' && livePaymentsOn(env))) return 0
  let added = 0
  for (const job of data.jobs) {
    const appointment = data.crmLinks?.find((link) => link.kind === 'appointment' && link.localId === job.id)?.remoteId ?? ''
    const queries = [
      `metadata['job_id']:'${job.id}'`,
      `metadata['jobId']:'${job.id}'`,
      appointment ? `metadata['appointment_id']:'${appointment}'` : '',
    ].filter(Boolean)
    const seen = new Set<string>()
    for (const query of queries) {
      for (const intent of await search(secret, query, fetchImpl)) {
        if (!intent.id || seen.has(intent.id) || intent.status !== 'succeeded') continue
        seen.add(intent.id)
        if (data.payments.some((payment) => payment.reference === intent.id)) continue
        const payment: Payment = {
          id: `pay_${intent.id}`.slice(0, 40),
          jobId: job.id,
          method: 'card',
          status: 'succeeded',
          amount: Math.round(intent.amount ?? 0) / 100,
          tip: 0,
          surcharge: 0,
          surchargePercent: 0,
          reference: intent.id,
          brand: '',
          last4: '',
          createdAt: new Date().toISOString(),
          confirmedAt: new Date().toISOString(),
          recordedByName: 'Stripe',
          recordedByUserId: null,
        }
        data.payments.push(payment)
        added += 1
      }
    }
  }
  return added
}
