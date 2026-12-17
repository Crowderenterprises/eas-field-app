/**
 * Integration seams.
 * Google Calendar and Stripe Terminal never call the network.
 * HighLevel calls the network only when HIGHLEVEL_TOKEN is set and HIGHLEVEL_SEND=1.
 * Otherwise record() returns not_configured and does not call fetch.
 * Customer texts and emails are never sent from here.
 */

export type NotConfigured = { ok: false; reason: 'not_configured' | 'not_sent' }
export type CrmDelivery = NotConfigured | { ok: true; reason: 'sent' }

export type CrmPayload = {
  locationId: string
  kind: string
  summary: string
  customerContact: 'not_sent' | 'suppressed'
  jobId: string | null
  customerName: string
  phone: string
  email: string
}

const HIGHLEVEL_UPSERT = 'https://services.leadconnectorhq.com/contacts/upsert'

function offline(): NotConfigured {
  return { ok: false, reason: 'not_configured' }
}

export const highlevel = {
  id: 'highlevel' as const,
  async pushContact(_input: { name: string; phone: string }): Promise<NotConfigured> {
    return offline()
  },
  async createInvoice(_input: { jobId: string; amount: number }): Promise<NotConfigured> {
    return offline()
  },
  async createPaymentLink(_input: { jobId: string; amount: number }): Promise<NotConfigured> {
    return offline()
  },
  async record(
    payload: CrmPayload,
    deps: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {},
  ): Promise<CrmDelivery> {
    const env = deps.env ?? process.env
    const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
    if (!token || env.HIGHLEVEL_SEND !== '1') return offline()
    const fetchImpl = deps.fetchImpl ?? globalThis.fetch
    const response = await fetchImpl(HIGHLEVEL_UPSERT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Version: '2021-07-28',
      },
      body: JSON.stringify({
        locationId: payload.locationId,
        name: payload.customerName,
        phone: payload.phone,
        email: payload.email || undefined,
        source: 'Express Air field app',
        tags: payload.customerContact === 'suppressed' ? ['mister brush', 'do-not-disturb'] : ['express-air'],
        customFields: [],
      }),
    })
    if (!response.ok) return { ok: false, reason: 'not_sent' }
    const contactId = await contactIdFrom(response)
    if (!contactId) return { ok: false, reason: 'not_sent' }
    const note = await fetchImpl(`https://services.leadconnectorhq.com/contacts/${contactId}/notes`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Version: '2021-07-28',
      },
      body: JSON.stringify({ body: `${payload.summary} No customer text or email was sent.` }),
    })
    if (!note.ok) return { ok: false, reason: 'not_sent' }
    return { ok: true, reason: 'sent' }
  },
}

async function contactIdFrom(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { contact?: { id?: string } }
    return body.contact?.id ?? ''
  } catch {
    return ''
  }
}

export const googleCalendar = {
  id: 'google-calendar' as const,
  async upsertJobEvent(_input: { jobId: string; title: string; date: string }): Promise<NotConfigured> {
    return offline()
  },
}

export const stripeTerminal = {
  id: 'stripe-terminal' as const,
  mode: 'mock' as const,
  async connectionToken(): Promise<NotConfigured> {
    return offline()
  },
}

export const INTEGRATIONS = [
  {
    id: 'highlevel',
    name: 'HighLevel CRM',
    connected: false,
    summary: 'Contacts, invoices, and payment links can be pushed here later. Nothing is sent now.',
  },
  {
    id: 'google-calendar',
    name: 'Google Calendar',
    connected: false,
    summary: 'Jobs stay in this app. A later adapter can mirror them onto the crew calendar.',
  },
  {
    id: 'stripe',
    name: 'Stripe',
    connected: false,
    summary:
      'Tap to Pay and card links are practice flows. A later native build can use Stripe Terminal on the phone. Pay links can later be real HighLevel invoice links.',
  },
] as const
