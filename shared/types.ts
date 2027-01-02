export type Role = 'owner' | 'office' | 'dispatcher' | 'technician'

export type JobStatus = 'scheduled' | 'on_my_way' | 'started' | 'completed' | 'cancelled'

/** Customer status set from the job's "Update status" menu. */
export type CustomerUpdateStatus = 'follow_up' | 'call_back' | 'reschedule_needed' | 'lost' | 'cancelled'

export type CustomerUpdate = {
  status: CustomerUpdateStatus
  /** Follow-up / call-back / requested new date, YYYY-MM-DD, or ''. */
  date: string
  /** HH:MM, or ''. */
  time: string
  /** Quoted amount for a follow-up. Hidden from the dispatcher. */
  quotedAmount: number | null
  note: string
  reason: string
  updatedAt: string
  updatedBy: string
  updatedRole: string
}

export type JobSource = 'direct' | 'mister_brush'

export type PayMethod = 'tap_to_pay' | 'card' | 'apple_pay' | 'google_pay' | 'zelle' | 'cash' | 'ach' | 'klarna' | 'affirm' | 'cash_app' | 'amazon_pay' | 'crypto' | 'link'

export type PayStatus = 'pending' | 'succeeded' | 'failed'

export type JobPayState = 'unpaid' | 'link_sent' | 'pending' | 'partial' | 'paid' | 'unknown'

export type TipSplit = 'tech' | 'house' | 'split'

export type PayMode = 'percent' | 'percent_after_materials' | 'flat'

export type ServiceArea = {
  id: string
  kind: 'zip' | 'name'
  value: string
}

export type PayTerms = {
  mode: PayMode
  commissionRate: number
  flatByItem: Record<string, number>
  tipsEnabled: boolean
  tipSplit: TipSplit
  tipTechShare: number
  effectiveDate: string
}

export type Tech = {
  id: string
  name: string
  phone: string
  commissionRate: number
  color: string
  active: boolean
  payMode: PayMode
  flatByItem: Record<string, number>
  tipsEnabled: boolean
  tipSplit: TipSplit
  tipTechShare: number
  areas: ServiceArea[]
  homeAddress?: string
  homeLat?: number | null
  homeLng?: number | null
  /** Present when home coords are stripped for office. True when a home start is saved. */
  homeSet?: boolean
}

export type Customer = {
  id: string
  name: string
  phone: string
  email: string
  line1: string
  city: string
  state: string
  zip: string
  neighborhood: string
  lat: number
  lng: number
  notes: string
  /** Address string that produced the stored lat/lng. */
  geocodedAddress?: string
  /** True when the pin is the city and state only, because the street address did not match. */
  geocodeApproximate?: boolean
}

export type CatalogItem = {
  id: string
  name: string
  category: string
  description: string
  price: number
  checklist: string[]
  active: boolean
  unit: string
  sortOrder: number
  sample: boolean
}

export type ChecklistItem = { id: string; label: string; done: boolean }

export type JobLine = {
  id: string
  catalogId: string | null
  name: string
  description: string
  price: number
  quantity: number
  unit: string
  standardPrice: number | null
  changedFromStandard: boolean
  partsMaterials: boolean
  checklist: ChecklistItem[]
}

export type Job = {
  id: string
  unpricedCustomLineIds?: string[]
  customerId: string
  techId: string | null
  date: string
  start: string
  end: string
  status: JobStatus
  source: JobSource
  doNotMessage?: boolean
  lines: JobLine[]
  customerNotes: string
  officeNotes: string
  createdAt: string
  paySignName: string
  paySignDataUrl: string
  paySignedAt: string | null
  paySignIp: string
  signedTotal: number | null
  originalLines: { name: string; description: string; quantity: number; price: number }[]
  recordedByName: string
  recordedByUserId: string | null
  updatedAt: string
  payTerms: PayTerms | null
  onMyWaySentAt: string | null
  onMyWayTexted: boolean
  onMyWayEmailed?: boolean
  onMyWayTextSkip?: string
  /** On my way text/email is being sent in the background. */
  onMyWayPending?: boolean
  onMyWayEmailSkip?: string
  /** Set on bootstrap. True when this customer has a CRM contact link. */
  customerLinked?: boolean
  arrivedAt: string | null
  completedAt?: string | null
  jobNumber?: number | null
  estimateSignToken: string
  estimateSignCreatedAt?: string | null
  estimateSignUrl: string
  estimateRemoteId: string
  estimateRemoteNumber: string
  estimateRemoteStatus: string
  /** Set when the customer signed the estimate remotely on the estimates site. Drives the in-app signed notice. */
  remoteSignedAt?: string | null
  routeOrder?: number
  payLabel?: 'Paid' | 'Awaiting payment' | 'Payment unknown'
  /** Imported from the CRM with no paid tag, note, or invoice. */
  paymentUnknown?: boolean
  /** Latest customer status from the "Update status" menu, or null when cleared. */
  customerUpdate?: CustomerUpdate | null
  /** Pay-only record for an estimate signed on the estimates site that has no worker-app job. Hidden from jobs/routes; never synced to Mister Brush. */
  payOnly?: boolean
  keepOffMisterBrush?: boolean
  /** The pay-only customer's CRM contact is a Mister Brush contact (paid invoice uses the DND-safe sender). */
  payOnlyMisterBrush?: boolean
}

export type ChangeOrderLine = {
  id: string
  catalogId: string | null
  name: string
  description: string
  quantity: number
  price: number
}

export type ChangeOrderDiff = {
  kind: 'added' | 'removed' | 'changed'
  name: string
  detail: string
  price: number
}

export type ChangeOrderHistory = {
  at: string
  actor: string
  role: string
  detail: string
}

export type ChangeOrder = {
  id: string
  jobId: string
  number: number
  status: 'pending' | 'signed'
  previousLines: ChangeOrderLine[]
  lines: ChangeOrderLine[]
  added: ChangeOrderDiff[]
  removed: ChangeOrderDiff[]
  changed: ChangeOrderDiff[]
  previousTotal: number
  newTotal: number
  token: string
  signatureName: string
  signatureDataUrl: string
  signedAt: string | null
  createdAt: string
  createdByName: string
  createdByUserId: string | null
  history: ChangeOrderHistory[]
}

export type Payment = {
  id: string
  jobId: string
  method: PayMethod
  status: PayStatus
  amount: number
  tip: number
  surcharge: number
  surchargePercent: number
  reference: string
  brand: string
  last4: string
  createdAt: string
  confirmedAt: string | null
  recordedByName: string
  recordedByUserId: string | null
  surchargeRefunded?: number
  refundedAmount?: number
  /** Set when a card receipt was queued for this payment, so it is never sent twice. */
  receiptQueuedAt?: string
  /** Mister Brush paid invoice after a Stripe payment: claimed before sending so it is never sent twice. */
  mbInvoiceClaimedAt?: string
  mbInvoiceSentAt?: string
  /** Zelle confirmed automatically from a Chase alert email. */
  autoConfirmed?: boolean
  /** Chase Zelle transaction number. */
  zelleTransactionNumber?: string
  zelleSenderName?: string
}

export type CashHandoff = {
  id: string
  techId: string
  amount: number
  note: string
  createdAt: string
  recordedByName: string
  recordedByUserId: string | null
  weekStart?: string
  weekEnd?: string
  payoutDate?: string
}

export type SurchargeRefund = {
  id: string
  paymentId: string
  jobId: string
  stripePaymentId: string
  amount: number
  funding: string
  status: 'refunded' | 'needed'
  reason: string
  createdAt: string
}

export type PayLink = {
  token: string
  jobId: string
  amount: number
  createdAt: string
  sentVia: 'sms' | 'email' | null
  sentAt: string | null
}

export type Message = {
  id: string
  jobId: string
  authorName: string
  authorRole: Role
  body: string
  createdAt: string
}

export type EstimateLine = { id: string; name: string; price: number; quantity?: number; description?: string; catalogId?: string | null }

export type Estimate = {
  id: string
  customerId: string
  techId: string | null
  status: 'draft' | 'signed'
  lines: EstimateLine[]
  note: string
  signatureName: string
  signatureDataUrl: string
  signedAt: string | null
  createdAt: string
  jobId: string | null
}

export type TimeEntry = {
  id: string
  techId: string
  inAt: string
  outAt: string | null
}

export type ReviewRequest = {
  id: string
  jobId: string
  channel: 'sms' | 'email' | 'both'
  preview: string
  createdAt: string
  sent?: boolean
  channels?: Array<'sms' | 'email'>
}

export type Payout = {
  id: string
  techId: string
  amount: number
  note: string
  createdAt: string
}

export type Settlement = {
  id: string
  start: string
  end: string
  note: string
  createdAt: string
}

export type Activity = {
  id: string
  jobId: string | null
  text: string
  createdAt: string
}

export type Photo = {
  id: string
  jobId: string
  kind: 'before' | 'after'
  label: string
  dataUrl: string
  createdAt: string
  recordedByName: string
  recordedByUserId: string | null
}

export type Settings = {
  collectOnSite: boolean
  zelleName: string
  zelleContact: string
  zelleMemo: string
  reviewUrl: string
  misterBrushSplit: number
  payoutWeekday: 'sunday' | 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday'
  cardSurchargePercent: number
  payOverTimeMinimum: number
  tapToPayProvider: 'payment_for_stripe' | 'stripe_dashboard' | 'stripe_terminal'
  documentMessage: string
}

export type DocumentSend = {
  id: string
  jobId: string
  estimateId: string | null
  kind: 'invoice' | 'estimate'
  channel: 'sms' | 'email'
  messageId: string
  status: string
  createdAt: string
  recordedByName: string
}

export type TapAttempt = {
  nonce: string
  jobId: string
  amountCents: number
  feeCents: number
  tipCents: number
  cardChoice: 'credit' | 'debit' | 'prepaid' | 'unknown'
  createdAt: string
  usedAt: string | null
  paymentRef: string | null
}

export type Invoice = {
  id: string
  jobId: string
  paymentId: string
  number: string
  customerName: string
  lines: { name: string; price: number }[]
  balance: number
  surcharge: number
  surchargePercent: number
  tip: number
  total: number
  method: PayMethod
  last4: string
  signatureName: string
  signatureDataUrl: string
  signedAt: string | null
  delivery: 'would_send' | 'suppressed'
  preview: string
  createdAt: string
  recordedByName: string
  recordedByUserId: string | null
}

export type CrmKind = 'job_completed' | 'payment_recorded' | 'note_added' | 'estimate_signed'

export type CrmEvent = {
  id: string
  kind: CrmKind
  jobId: string | null
  summary: string
  customerContact: 'not_sent' | 'suppressed'
  locationId: string
  status: 'held' | 'sent'
  reason: 'not_configured' | 'not_sent' | 'sent'
  createdAt: string
  /** Queued during a save; delivered to HighLevel in the background after the response. */
  pendingDelivery?: boolean
  customerId?: string | null
  deliveryAttempts?: number
}

export type AppUser = {
  id: string
  username: string
  name: string
  role: Role
  techId: string | null
  passwordHash: string
  passwordSalt: string
  active: boolean
  nameConfirmed?: boolean
}

export type AuthSession = {
  id: string
  userId: string
  tokenHash: string
  createdAt: string
  expiresAt: string
}

export type AuditEntry = {
  id: string
  at: string
  actor: string
  role: string
  action: 'payment' | 'price_change' | 'zelle_confirm' | 'user_change' | 'pay_rule' | 'crm_sync' | 'change_order' | 'tap_test' | 'assign' | 'tech_home' | 'tech_name' | 'sign_in_refused'
  detail: string
  userId: string | null
}

export type CalendarDryRun = {
  id: string
  jobId: string
  action: 'create' | 'update'
  title: string
  date: string
  start: string
  end: string
  mode: 'dry_run' | 'sent'
  createdAt: string
}

export type GoogleAllowEntry = {
  id: string
  email: string
  role: Role
  techId: string | null
  name: string
  active: boolean
  commissionRate?: number
  homeAddress?: string
  phone?: string
}

export type UnmatchedPayment = {
  id: string
  stripePaymentId: string
  chargeId: string
  amount: number
  description: string
  reference: string
  funding: string
  last4: string
  brand: string
  createdAt: string
  reason: string
}

/** A Chase Zelle alert the app could not match to exactly one job. The office applies or dismisses it. */
export type UnmatchedZelle = {
  id: string
  senderName: string
  amount: number
  sentDate: string
  transactionNumber: string
  memo: string
  gmailMessageId: string
  reason: string
  createdAt: string
}

/** Every Chase Zelle transaction the app has seen, so the same one is never applied twice. */
export type ZelleAlertRecord = {
  transactionNumber: string
  gmailMessageId: string
  senderName: string
  amount: number
  sentDate: string
  memo: string
  outcome: 'confirmed' | 'unmatched' | 'ignored' | 'applied' | 'dismissed'
  jobId: string | null
  unmatchedId: string | null
  receivedAt: string
}

export type PayRuleChange = {
  id: string
  techId: string
  at: string
  effectiveDate: string
  actor: string
  actorUserId: string | null
  detail: string
}

export type ZipMove = {
  id: string
  zip: string
  fromTechId: string | null
  toTechId: string
  at: string
  actor: string
  actorUserId: string | null
}

export type CrmLink = {
  kind: 'contact' | 'opportunity' | 'appointment' | 'note' | 'invoice' | 'product' | 'payment' | 'media'
  localId: string
  remoteId: string
  updatedAt: string
  /** Last HighLevel assigned user seen on this appointment. Used so a pull does not wipe an office assignment. */
  assignedUserId?: string
}

export type PayoutWeekStatus = 'pending' | 'approved' | 'paid'

export type PayoutWeek = {
  id: string
  techId: string
  weekStart: string
  weekEnd: string
  status: PayoutWeekStatus
  amount: number
  updatedAt: string
  paidAt: string | null
  note: string
}

export type SyncPlanRow = {
  id: string
  direction: 'out' | 'in'
  kind: string
  summary: string
  wouldSend: false
  createdAt: string
}

export type TapTestRecord = {
  optionId: string
  label: string
  href: string
  at: string
  actor: string
}

export type ClientErrorNote = {
  at: string
  message: string
  page: string
}

export type ProblemReport = {
  id: string
  at: string
  message: string
  userName: string
  role: string
  userId: string | null
  page: string
  appVersion: string
  clientErrors: ClientErrorNote[]
}

export type ErrorLogEntry = {
  id: string
  at: string
  source: 'client' | 'server'
  message: string
  stack: string
  page: string
  userName: string
  role: string
}

export type StoreData = {
  anchorDate: string
  settings: Settings
  techs: Tech[]
  customers: Customer[]
  catalog: CatalogItem[]
  jobs: Job[]
  payments: Payment[]
  links: PayLink[]
  messages: Message[]
  estimates: Estimate[]
  timeEntries: TimeEntry[]
  reviews: ReviewRequest[]
  payouts: Payout[]
  payoutWeeks?: PayoutWeek[]
  cashHandoffs: CashHandoff[]
  settlements: Settlement[]
  activity: Activity[]
  photos: Photo[]
  invoices: Invoice[]
  crmOutbox: CrmEvent[]
  auditLog: AuditEntry[]
  calendarOutbox: CalendarDryRun[]
  users: AppUser[]
  sessions: AuthSession[]
  googleAllowlist: GoogleAllowEntry[]
  payRuleLog: PayRuleChange[]
  zipMoves: ZipMove[]
  crmLinks: CrmLink[]
  processedWebhooks: string[]
  processedStripeIds: string[]
  unmatchedPayments: UnmatchedPayment[]
  unmatchedZelle?: UnmatchedZelle[]
  zelleAlerts?: ZelleAlertRecord[]
  tapAttempts: TapAttempt[]
  surchargeRefunds: SurchargeRefund[]
  syncPlan: SyncPlanRow[]
  documentSends: DocumentSend[]
  changeOrders: ChangeOrder[]
  /** Hashed identifiers of signing links cleared after an unsigned estimate was edited. */
  supersededEstimateLinks?: string[]
  /** Automatic pay link after signing: start time (only later signatures send) and one record per estimate. */
  autoPayLink?: {
    since?: string
    records?: Record<string, { key: string; jobId: string; estimateNumber: string; status: 'claimed' | 'sent' | 'skipped' | 'failed' | 'baseline'; detail: string; claimedAt: string; finishedAt?: string; texted?: boolean; emailed?: boolean; dndRestored?: boolean; attempts?: number }>
    seenRemote?: Record<string, string>
  }
  tapTestLog?: TapTestRecord[]
  problemReports?: ProblemReport[]
  errorLog?: ErrorLogEntry[]
}

export type JobMoney = {
  price: number
  paidAmount: number
  tipAmount: number
  balance: number
  state: JobPayState
}
