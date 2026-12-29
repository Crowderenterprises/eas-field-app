import { stripHomeAddress, techHome } from '../shared/homePrivacy.ts'
import { hidePartnerFromTech } from '../shared/partnerPrivacy.ts'
import { jobMoney } from '../shared/selectors.ts'
import type { Job, StoreData } from '../shared/types.ts'

const MONEY_KEYS = new Set([
  'price',
  'amount',
  'tip',
  'tips',
  'tipPay',
  'tipAmount',
  'surcharge',
  'surchargePercent',
  'surchargeRefunded',
  'commission',
  'commissionRate',
  'balance',
  'total',
  'subtotal',
  'earned',
  'paidOut',
  'paidAmount',
  'signedTotal',
  'standardPrice',
  'flatByItem',
  'misterBrushSplit',
  'payOverTimeMinimum',
  'revenue',
  'unpaid',
  'booked',
  'owed',
  'collected',
  'cashHeld',
  'cashTips',
  'cardTips',
  'handedIn',
  'cashCollected',
  'net',
  'previousTotal',
  'newTotal',
  'unitPrice',
  'monetaryValue',
  'quotedAmount',
])

export function payLabelFor(data: StoreData, job: Job): 'Paid' | 'Awaiting payment' | 'Payment unknown' {
  const money = jobMoney(data, job)
  if (money.state === 'unknown') return 'Payment unknown'
  return money.balance <= 0 ? 'Paid' : 'Awaiting payment'
}

export function stripMoney<T>(value: T): T {
  return strip(value) as T
}

function strip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strip)
  if (!value || typeof value !== 'object') return value
  const next: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (MONEY_KEYS.has(key)) continue
    next[key] = strip(entry)
  }
  return next
}

export function scopeDispatcher(data: StoreData): StoreData {
  const jobs = data.jobs.filter((job) => job.status !== 'cancelled').map((job) => ({
    ...job,
    payLabel: payLabelFor(data, job),
    lines: job.lines.map((line) => ({ ...line, price: 0, standardPrice: null })),
    originalLines: (job.originalLines ?? []).map((line) => ({ ...line, price: 0 })),
    signedTotal: null,
    payTerms: null,
  }))
  return hidePartnerFromTech(stripMoney({
    ...data,
    jobs,
    payments: [],
    invoices: [],
    estimates: data.estimates.map((estimate) => ({
      ...estimate,
      lines: estimate.lines.map((line) => ({ ...line, price: 0 })),
    })),
    changeOrders: [],
    payouts: [],
    payoutWeeks: [],
    cashHandoffs: [],
    crmOutbox: [],
    unmatchedPayments: [],
    unmatchedZelle: [],
    zelleAlerts: [],
    surchargeRefunds: [],
    catalog: data.catalog.map((item) => ({ ...item, price: 0 })),
    techs: data.techs.map((tech) => ({
      ...stripHomeAddress(tech),
      homeSet: Boolean(techHome(tech)),
      commissionRate: 0,
      flatByItem: {},
      tipsEnabled: false,
      tipTechShare: 0,
    })),
    settings: {
      ...data.settings,
      misterBrushSplit: 0,
      payOverTimeMinimum: 0,
    },
    payRuleLog: [],
    auditLog: [],
    users: [],
    sessions: [],
    googleAllowlist: [],
    activity: data.activity.filter((entry) => !/\$\d/.test(entry.text) && !/commission|payout|zelle|invoice|surcharge|tip|cash/i.test(entry.text)),
  }))
}

export function dispatcherMayCall(method: string, pathName: string) {
  if (pathName === '/api/bootstrap' || pathName === '/api/office/customers' || pathName === '/api/route' || pathName === '/api/geocode') return method === 'GET'
  if (pathName === '/api/locations') return method === 'GET'
  if (pathName === '/api/health' || pathName === '/api/auth' || pathName === '/api/readiness') return method === 'GET'
  if (pathName === '/api/dispatch/reorder' && method === 'POST') return true
  if (pathName === '/api/estimates/check-pending' && method === 'POST') return true
  if (pathName === '/api/dispatch/optimize' && method === 'GET') return true
  if (pathName === '/api/dispatch/optimize/accept' && method === 'POST') return true
  if (pathName === '/api/office/assign-hints' && method === 'GET') return true
  if (/^\/api\/customers\/[^/]+\/geocode$/.test(pathName) && method === 'POST') return true
  if (/^\/api\/jobs\/[^/]+$/.test(pathName) && method === 'PATCH') return true
  if (/^\/api\/jobs\/[^/]+\/customer-status$/.test(pathName) && method === 'POST') return true
  if (pathName === '/api/jobs' && method === 'POST') return true
  if (pathName === '/api/customers' && method === 'POST') return true
  if (/^\/api\/customers\/[^/]+$/.test(pathName) && method === 'PATCH') return true
  return false
}

/** Pages a dispatcher may open. Everything else in the app is blocked for her. */
export function dispatcherMayOpenPage(pathName: string) {
  const path = pathName.replace(/\/+$/, '') || '/'
  if (path === '/' || path === '/office/jobs' || path === '/office/dispatch' || path === '/office/route' || path === '/office/customers') return true
  if (/^\/office\/jobs\/[^/]+$/.test(path)) return true
  if (path === '/office/follow-ups') return true
  if (['/google-sign-in', '/google-name', '/account-not-setup', '/welcome'].includes(path)) return true
  return false
}
