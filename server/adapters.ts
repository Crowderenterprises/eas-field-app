/**
 * Integration seams. These functions never call the network.
 * A later build can replace the bodies with HighLevel, Google Calendar,
 * and Stripe Terminal without changing the screens.
 */

export type NotConfigured = { ok: false; reason: 'not_configured' }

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
