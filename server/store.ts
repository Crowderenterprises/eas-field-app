import { createHash, randomBytes } from 'node:crypto'
import type { LocationHost } from './locations.ts'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { effectiveSurchargePercent, payOverTimeAvailable, proportionalSurchargeRefund, surchargeAppliesToMethod, surchargeForFunding, surchargePlanFromEnv, type CardFunding, type SurchargeChannel } from '../shared/billing.ts'
import { BRAND, REVIEW_URL, ZELLE, normalizeZelleSettings } from '../shared/brand.ts'
import { addDays, formatAddress, nyDateISO, round2 , weekRange } from '../shared/format.ts'
import { easternTime as easternClock } from '../shared/activityFeed.ts'
import { normalizePayoutWeekday, payoutDateForWeek, settlementWeek } from '../shared/payout.ts'
import { isMaterialsCategory, parseZips, techIdForZip } from '../shared/payRules.ts'
import { isDroppedPayMethod } from '../shared/payMethods.ts'
import { tipFromPercent, tipPercentOf } from '../shared/payTip.ts'
import { diffLines, lineTotal, pendingChangeOrder, snapshotLines } from '../shared/changeOrders.ts'
import { stripeLineDescription } from '../shared/lineText.ts'
import { techShortName } from '../shared/names.ts'
import { isDnd, jobMoney, jobPrice, lineAmount, lineQuantity, payoutBreakdown, techStatement } from '../shared/selectors.ts'
import { buildPaymentForStripeLink, tapCallbackUrl, tapLaunchDescription, tapLaunchTotals, type TapCardChoice } from '../shared/paymentForStripe.ts'
import { payLinkSms } from '../shared/payLinkMessage.ts'
import { reviewRequestPlan } from '../shared/reviewMessage.ts'
import { zelleQrUrl, zelleReceivedMessage, zelleSendMessage } from '../shared/zelleMessage.ts'
import { cashReceivedMessage } from '../shared/cashMessage.ts'
import { reviewIsBlocked } from '../shared/reviewMessage.ts'
import { appointmentEta, customerMessageSkip, notSentLine, onMyWayAlreadyHandled, onMyWayEmailHtml, onMyWaySms, ON_MY_WAY_EMAIL_SUBJECT } from '../shared/showUp.ts'
import { jobPayCode } from '../shared/jobNumber.ts'
import { fileURLToPath } from 'node:url'
import { DEFAULT_ZELLE_IGNORE_SENDERS, isIgnoredZelleSender, jobNumbersInMemo, parseZelleAmount, sameMoney, zelleNameMatches } from '../shared/zelleAlert.ts'
import { jobIdForTapReference, readTapReference, tapAmountMatches, tapChargeSplit, tapReference } from '../shared/tapPay.ts'
import { assignJobNumbers, nextJobNumber } from '../shared/jobNumber.ts'
import { TAP_TEST_OPTIONS, tapTestOption } from '../shared/tapTest.ts'
import { terminalIosUrl } from '../shared/stripeApps.ts'
import { shiftStore } from '../shared/shift.ts'
import { stripHome, techHome } from '../shared/homePrivacy.ts'
import { estimateDrive, estimateMatrix, formatDriveHint, nearestNeighborOrder, orderFromTrip, timesConflict, type DriveMatrix, type OptimizeStop } from '../shared/routeOptimize.ts'
import { customerNeedsGeocode, needsGeocode, validCoords, type LatLng } from '../shared/routeMap.ts'
import type {
  CatalogItem,
  ChangeOrder,
  ChecklistItem,
  Customer,
  Estimate,
  Invoice,
  UnmatchedPayment,
  UnmatchedZelle,
  ZelleAlertRecord,
  TapTestRecord,
  Job,
  JobLine,
  JobSource,
  JobStatus,
  CustomerUpdate,
  CustomerUpdateStatus,
  PayMethod,
  Payment,
  AppUser,
  AuditEntry,
  PayTerms,
  Role,
  Settings,
  StoreData,
  Tech,
  ClientErrorNote,
  ErrorLogEntry,
  ProblemReport,
} from '../shared/types.ts'
import { APP_VERSION } from '../shared/appVersion.ts'
import {
  collectMbSyncEvents,
  deliverMbSync,
  mbSyncLogForOwner,
  mbSyncOn,
  nextPhotoBatchDue,
  releaseDuePhotoBatches,
  snapshotForMbSync,
  isMisterBrushJob,
  verifyMbLink,
  stripMbSync,
} from './mbSync.ts'
import { AccessError, authPlan, currentViewer, dispatchOnly, isDispatchRole, financeOnly, officeOnly, optimizeOnly, ownerOnly, ownEstimate, ownJob, scopeStore } from './access.ts'
import { googleCalendar, highlevel } from './adapters.ts'
import { customerContactFor, payloadFor, queueCrm } from './crm.ts'
import { crmDryRun } from './crmDryRun.ts'
import { invoicesCsv, jobsCsv, paymentsCsv, payoutsCsv } from './exportCsv.ts'
import { hashPassword, hashToken, newSessionToken, passwordMatches, passwordNeedsRehash } from './passwords.ts'
import {
  confirmStripeTestIntent,
  createStripeTestCheckout,
  createStripeTestIntent,
  publishableKeyKind,
  readStripeConfirmationToken,
  readStripePaymentMethod,
  readStripeTapPayment,
  readStripeTestCheckout,
  readStripeTestIntent,
  refundStripeAmount,
  livePaymentsOn,
  stripeKeyKind,
  stripeModeReady,
  stripePlan,
  tapIdsFromCallback,
  type MethodRead,
  type PayKind,
} from './stripeCheckout.ts'
import { FetchCache, OutsideReadMissing } from './fetchCache.ts'

/** fetch that gives up after a time limit, so a sleeping outside service cannot hang a request forever. */
function timedFetch(base: typeof fetch, ms: number): typeof fetch {
  return ((input: Parameters<typeof fetch>[0], init?: RequestInit) => base(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(ms) })) as typeof fetch
}
import { runWithDeferredCrm } from './background.ts'
import { deliverCustomerStatusCrm, queueCustomerStatusCrm } from './customerStatusCrm.ts'
import { CUSTOMER_UPDATE_LABEL, isCustomerUpdateStatus } from '../shared/customerStatus.ts'
import { openDatabase, readAppRecord, readAppVersion, sanitizeDbError, withLockedDocument, writeAppDocument, writeAppDocumentIfVersion, type Db } from './postgres.ts'
import { createLiveStore, createSeed, refreshSampleEstimateContent, SAMPLE_HOMES, storeLooksLikeSample } from './seed.ts'
import { customerGeocodeOn, lookupCustomerGeocode, lookupGeocode, lookupTable, lookupTrip } from './routeLookup.ts'
import { applyImportedAppointments, correctImportedJobDates, fetchHistoryAppointments, fetchHistoryEvents, fetchPaidInvoices, fetchUpcomingAppointments, highlevelImportOn, importedJobDatesDiffer, pulledAppointmentIds, reconcileMissingWindowAppointments } from './highlevelImport.ts'
import { OFFICE_PULL_MIN_GAP_MS, pullBackoffMs } from './highlevelPull.ts'
import { bootErrorMessage, bootErrorStatus, bootLog } from './bootLog.ts'
import { retryOnStaleCopy } from './bootRetry.ts'
import { settledOutsideApp } from '../shared/settledHistory.ts'
import { applyOfficeConfig } from './officeConfig.ts'
import { applyPaidInvoices, loadCrmState, markUnknownImportedPayments, restoreImportedCompletions, syncAppointmentAssignment, syncPilotCrm } from './pilotCrm.ts'
import { rebuildPaymentsFromStripe } from './stripeRebuild.ts'
import { buildJobDocument, DEFAULT_DOCUMENT_MESSAGE, fillDocumentMessage, sendDocument } from './highlevelSend.ts'
import { isStripePaidMethod, sendMisterBrushPaidInvoice, type MbInvoiceResult } from './mbPaidInvoice.ts'
import { invoiceChangeSignatures, localInvoiceSignature, resolveInvoiceSignature } from './invoiceSignature.ts'
import { isSignatureImage } from '../shared/signature.ts'
import { estimatesConfigured, listRemoteEstimates, readRemoteEstimate, readRemoteEstimateDetails, readRemoteSignature, type RemoteEstimateDetails } from './estimatesApi.ts'
import { autoPayLinkSendingOn, readCrmContact, sendSignedPayLink, type AutoPayLinkRecord } from './autoPayLink.ts'
import { OWNER_TECH_ID, sampleDataOn, tapAppFromEnv } from './sampleData.ts'
import { applyDemoTechUsers } from './demoTechUsers.ts'
import { dispatcherGoogleEmail, finishGoogleLogin, googleStartUrl } from './googleAuth.ts'
import { readGoogleSession, signGoogleSession } from './googleSession.ts'
import { ALLOWED_USERS_VALUE_NAME, NOT_SET_UP, allowedTechsMissing, allowedUsersJson, applyAllowedUsers, highLevelUsersReady, ownerGoogleEmails, parseAllowedUsers, readHighLevelAllowedUsers, syncAllowedTechs, writeHighLevelAllowedUsers } from './allowedUsers.ts'
import { highlevelSendOn, outboundPlan, parseInbound, previewWrite, sendWrites, webhookSecretOk } from './highlevelSync.ts'
import { loadHighLevelConfig } from './highlevelConfig.ts'
import { parsePriceCsv } from './priceBook.ts'

function freshStore() {
  if (sampleDataOn()) return createSeed(nyDateISO())
  const live = createLiveStore(nyDateISO())
  applyOfficeConfig(live)
  renameOwnerTech(live)
  return live
}

/** Live pilot tech tech_crowder was stored as Mr. Crowder. Rename only that leftover label. */
export function renameOwnerTech(data: StoreData): boolean {
  const tech = data.techs.find((entry) => entry.id === OWNER_TECH_ID)
  if (!tech || tech.name !== 'Mr. Crowder') return false
  tech.name = 'Ben'
  for (const entry of data.googleAllowlist ?? []) {
    if (entry.techId === OWNER_TECH_ID && entry.role === 'technician' && entry.name === 'Mr. Crowder') entry.name = 'Ben'
  }
  return true
}

function pilotMemory() {
  return !sampleDataOn() && !process.env.DATABASE_URL
}

/** Sample dates move forward with the calendar. Live imported dates stay on the HighLevel day. */
export function shiftSampleDates(data: StoreData): boolean {
  if (!sampleDataOn()) return false
  return shiftStore(data, nyDateISO())
}

function stripePayCopy(testText: string, liveText: string) {
  return liveStripeReady() || publishableKeyKind(process.env.STRIPE_PUBLISHABLE_KEY) === 'live' ? liveText : testText
}

function liveStripeReady() {
  if (!livePaymentsOn()) return false
  const dedicated = process.env.STRIPE_LIVE_SECRET_KEY?.trim() ?? ''
  const liveHook = process.env.STRIPE_LIVE_WEBHOOK_SECRET?.trim() ?? ''
  if (stripeKeyKind(dedicated) === 'live' && liveHook) return true
  return stripeKeyKind(process.env.STRIPE_SECRET_KEY) === 'live'
}

function stripeKeyRefused(kind: ReturnType<typeof stripeKeyKind>) {
  if (kind === 'invalid') return true
  if (kind === 'live') return !livePaymentsOn()
  return false
}

export class HttpError extends Error {
  status: number
  extra?: Record<string, unknown>
  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message)
    this.status = status
    this.extra = extra
  }
}

const STATUSES: JobStatus[] = ['scheduled', 'on_my_way', 'started', 'completed', 'cancelled']
const SOURCES: JobSource[] = ['direct', 'mister_brush']

export function uid(prefix: string): string {
  return `${prefix}_${randomBytes(4).toString('hex')}`
}

function localViewSignature(data: StoreData, invoice: Invoice, job: Job | undefined) {
  if (job) {
    const current = localInvoiceSignature(data, job)
    if (current.signed) return { signatureName: current.name, signatureDataUrl: current.image, signedAt: current.signedAt }
  }
  if (isSignatureImage(invoice.signatureDataUrl)) return { signatureName: invoice.signatureName || invoice.customerName, signatureDataUrl: invoice.signatureDataUrl, signedAt: invoice.signedAt }
  if (invoice.signedAt || invoice.signatureName) {
    const name = invoice.signatureName && invoice.signatureName !== 'Signed in CRM' && invoice.signatureName !== 'Signed' ? invoice.signatureName : invoice.customerName
    return { signatureName: name, signatureDataUrl: '', signedAt: invoice.signedAt }
  }
  return { signatureName: '', signatureDataUrl: '', signedAt: null }
}

function clone<T>(value: T): T {
  return structuredClone(value)
}

function onMyWayEta(data: StoreData, job: Job): string {
  const customer = data.customers.find((entry) => entry.id === job.customerId)
  const here = customer && !needsGeocode(customer.lat, customer.lng) ? { lat: customer.lat, lng: customer.lng } : null
  let from: { lat: number; lng: number } | null = null
  const earlier = data.jobs
    .filter((entry) => entry.techId && entry.techId === job.techId && entry.date === job.date && entry.id !== job.id && entry.status !== 'cancelled' && entry.start < job.start)
    .sort((a, b) => b.start.localeCompare(a.start))[0]
  const previous = earlier ? data.customers.find((entry) => entry.id === earlier.customerId) : undefined
  if (previous && !needsGeocode(previous.lat, previous.lng)) from = { lat: previous.lat, lng: previous.lng }
  if (!from) {
    const tech = data.techs.find((entry) => entry.id === job.techId)
    if (tech && typeof tech.homeLat === 'number' && typeof tech.homeLng === 'number' && !needsGeocode(tech.homeLat, tech.homeLng)) {
      from = { lat: tech.homeLat, lng: tech.homeLng }
    }
  }
  if (from && here) {
    const minutes = Math.max(1, Math.round(estimateDrive(from, here).durationSec / 60))
    return `in about ${minutes} minutes`
  }
  return appointmentEta(job.start)
}

function surchargePlan() {
  return surchargePlanFromEnv()
}

function feeFor(balance: number, method: PayMethod, funding: CardFunding | 'non_card', country?: string) {
  if (method === 'tap_to_pay') return { surcharge: 0, surchargePercent: 0 }
  const plan = surchargePlan()
  if (!surchargeAppliesToMethod(method, plan)) return { surcharge: 0, surchargePercent: 0 }
  const channel: SurchargeChannel = 'online'
  const surcharge = surchargeForFunding(balance, funding, channel, plan, country)
  return { surcharge, surchargePercent: effectiveSurchargePercent(balance, surcharge) }
}

const SIGN_FIRST = 'The customer needs to sign the estimate first.'
const CHANGE_ORDER_FIRST = 'The customer needs to sign the change order first.'

function signedJob(job: Job, data?: StoreData): boolean {
  if (job.paySignedAt && job.paySignName) return true
  if (job.estimateRemoteStatus === 'approved') return true
  if (!data) return false
  return data.estimates.some((estimate) => estimate.status === 'signed' && (estimate.jobId === job.id || estimate.customerId === job.customerId))
}

function requireSigned(job: Job, data?: StoreData) {
  if (!signedJob(job, data)) throw new HttpError(400, SIGN_FIRST)
}

function requirePayable(job: Job, data: StoreData) {
  requireSigned(job, data)
  if (pendingChangeOrder(data, job.id)) throw new HttpError(400, CHANGE_ORDER_FIRST)
}

function jobCode(job: Job): string {
  return tapReference(job.id, job.jobNumber)
}

function channelsLabel(channels: Array<'sms' | 'email'>): string {
  const text = channels.includes('sms')
  const email = channels.includes('email')
  if (text && email) return 'text and email'
  if (email) return 'email'
  if (text) return 'text'
  return ''
}

async function notifyCashReceived(data: StoreData, job: Job, amount: number) {
  if (isDnd(job)) {
    data.activity.push({
      id: uid('act'),
      jobId: job.id,
      text: 'Not sent (Mister Brush/DND)',
      createdAt: new Date().toISOString(),
    })
    return
  }
  if (sampleDataOn() || !highlevelSendOn()) return
  const customer = data.customers.find((entry) => entry.id === job.customerId)
  if (!customer) return
  const contactId = data.crmLinks?.find((entry) => entry.kind === 'contact' && entry.localId === job.customerId)?.remoteId ?? ''
  const token = process.env.HIGHLEVEL_TOKEN?.trim() ?? ''
  let phone = customer.phone?.trim() ?? ''
  let email = customer.email?.trim() ?? ''
  let tags: string[] = []
  let dnd = false
  if (contactId && token) {
    const contactRes = await fetch(`https://services.leadconnectorhq.com/contacts/${encodeURIComponent(contactId)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', Version: '2021-07-28' },
    })
    const contactBody = contactRes.ok ? await contactRes.json().catch(() => ({})) as { contact?: { phone?: string; email?: string; tags?: string[]; dnd?: boolean }; phone?: string; email?: string; tags?: string[]; dnd?: boolean } : {}
    const contact = contactBody.contact ?? contactBody
    if (typeof contact.phone === 'string') phone = contact.phone
    if (typeof contact.email === 'string') email = contact.email
    tags = Array.isArray(contact.tags) ? contact.tags.map(String) : []
    dnd = contact.dnd === true
  }
  if (reviewIsBlocked({ misterBrush: isDnd(job), dnd, tags })) {
    data.activity.push({
      id: uid('act'),
      jobId: job.id,
      text: 'Not sent (Mister Brush/DND)',
      createdAt: new Date().toISOString(),
    })
    return
  }
  const canText = phone.replace(/\D/g, '').length >= 10
  const canEmail = email.includes('@') && !email.toLowerCase().includes('enterprisescrowder')
  if ((!canText && !canEmail) || !contactId || !token) return
  const message = cashReceivedMessage({ customerName: customer.name, amount })
  if (canText) {
    await fetch('https://services.leadconnectorhq.com/conversations/messages', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
      body: JSON.stringify({
        type: 'SMS',
        contactId,
        message,
        fromNumber: '+14704704078',
        toNumber: phone,
      }),
    })
  }
  if (canEmail) {
    await fetch('https://services.leadconnectorhq.com/conversations/messages', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
      body: JSON.stringify({
        type: 'Email',
        contactId,
        emailFrom: BRAND.email,
        emailTo: email,
        subject: 'We received your cash payment',
        html: `<p>${message}</p>`,
      }),
    })
  }
}

type ZelleAuto = { senderName: string; transactionNumber: string }

/**
 * The office Zelle confirmation, shared by the office button and the Chase alert auto-confirm.
 * Marks the waiting Zelle payment received (or records a new received Zelle payment), issues the invoice,
 * writes the job activity, queues the CRM event and completes a paid started job.
 */
async function confirmZelleInData(data: StoreData, id: string, inputAmount: number | undefined, auto?: ZelleAuto): Promise<{ payment: Payment; amount: number; paid: boolean }> {
  const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
  ownJob(data, id)
  requirePayable(job, data)
  const amount = inputAmount == null ? jobMoney(data, job).balance : amountOf(inputAmount)
  assertBalance(data, job, amount)
  const pending = data.payments.find((payment) => payment.jobId === id && payment.method === 'zelle' && payment.status === 'pending')
  const payment = pending ?? {
    id: uid('pay'),
    jobId: id,
    method: 'zelle' as const,
    status: 'succeeded' as const,
    amount,
    tip: 0,
    surcharge: 0,
    surchargePercent: 0,
    reference: `ZELLE-${jobCode(job)}-${uid('x').slice(-4).toUpperCase()}`,
    brand: 'Zelle',
    last4: '',
    createdAt: new Date().toISOString(),
    confirmedAt: new Date().toISOString(),
    ...actorStamp(),
  }
  if (pending) {
    if (Math.abs(pending.amount - amount) > 0.001) throw new HttpError(400, 'That amount does not match the Zelle payment waiting on this job.')
    pending.status = 'succeeded'
    pending.confirmedAt = new Date().toISOString()
  } else {
    data.payments.push(payment)
  }
  const saved = pending ?? payment
  if (auto) {
    saved.autoConfirmed = true
    saved.zelleTransactionNumber = auto.transactionNumber
    saved.zelleSenderName = auto.senderName
    saved.recordedByName = 'Chase Zelle alert'
    saved.recordedByUserId = null
  }
  issueInvoice(data, saved)
  if (auto) {
    audit(data, 'payment', `Chase alert auto-confirmed Zelle received for $${saved.amount.toFixed(2)} on ${id} (#${auto.transactionNumber}).`)
    data.activity.push({
      id: uid('act'),
      jobId: id,
      text: `Zelle $${saved.amount.toFixed(2)} from ${auto.senderName} auto-confirmed from Chase alert #${auto.transactionNumber}`,
      createdAt: new Date().toISOString(),
    })
  } else {
    audit(data, 'payment', `Office confirmed Zelle received for $${saved.amount.toFixed(2)} on ${id}.`)
    data.activity.push({
      id: uid('act'),
      jobId: id,
      text: `Zelle received, $${saved.amount.toFixed(2)}. No card surcharge.`,
      createdAt: new Date().toISOString(),
    })
  }
  await queueCrm(data, {
    kind: 'payment_recorded',
    jobId: id,
    summary: `Zelle received for $${saved.amount.toFixed(2)}.`,
    customerContact: customerContactFor(job),
  })
  await completeIfPaid(data, job, 'Paid job marked completed.')
  return { payment: saved, amount: saved.amount, paid: jobMoney(data, job).balance <= 0 }
}

function zelleIgnoreSenders(): string[] {
  try {
    const file = fileURLToPath(new URL('../config/zelle-alerts.json', import.meta.url))
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { ignoreSenders?: unknown }
    if (Array.isArray(parsed.ignoreSenders)) return parsed.ignoreSenders.map((entry) => String(entry)).filter(Boolean)
  } catch {
    // Fall back to the built-in list.
  }
  return DEFAULT_ZELLE_IGNORE_SENDERS
}

export type ZelleAlertInput = {
  senderName?: unknown
  amount?: unknown
  sentDate?: unknown
  transactionNumber?: unknown
  memo?: unknown
  gmailMessageId?: unknown
}

export type ZelleAlertResult = {
  outcome: 'confirmed' | 'unmatched' | 'ignored' | 'duplicate'
  transactionNumber: string
  jobId?: string | null
  jobCode?: string | null
  unmatchedId?: string | null
  reason?: string
  previousOutcome?: string
}

async function notifyZelleReceived(data: StoreData, job: Job, amount: number) {
  if (sampleDataOn() || !highlevelSendOn() || isDnd(job)) return
  const customer = data.customers.find((entry) => entry.id === job.customerId)
  if (!customer) return
  const phone = customer.phone?.trim() ?? ''
  const email = customer.email?.trim() ?? ''
  const canText = phone.replace(/\D/g, '').length >= 10
  // Owner rule (Dec 28, 2026): when the customer has an email, always send it to both text and email.
  const canEmail = email.includes('@') && !email.toLowerCase().includes('enterprisescrowder')
  if (!canText && !canEmail) return
  const contactId = data.crmLinks?.find((entry) => entry.kind === 'contact' && entry.localId === job.customerId)?.remoteId ?? ''
  const token = process.env.HIGHLEVEL_TOKEN?.trim() ?? ''
  if (!contactId || !token) return
  const message = zelleReceivedMessage({ customerName: customer.name, amount })
  if (canText) {
    await fetch('https://services.leadconnectorhq.com/conversations/messages', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
      body: JSON.stringify({
        type: 'SMS',
        contactId,
        message,
        fromNumber: '+14704704078',
        toNumber: phone,
      }),
    })
  }
  if (canEmail) {
    await fetch('https://services.leadconnectorhq.com/conversations/messages', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
      body: JSON.stringify({
        type: 'Email',
        contactId,
        emailFrom: BRAND.email,
        emailTo: email,
        subject: 'We received your Zelle payment',
        html: `<p>${message}</p>`,
      }),
    })
  }
}

/** Card / payment-link / Tap to Pay receipt, text and email, sent once per payment after it is saved. */
async function notifyCardReceived(data: StoreData, job: Job, payment: Payment) {
  if (sampleDataOn() || !highlevelSendOn()) return
  if (isDnd(job)) {
    data.activity.push({ id: uid('act'), jobId: job.id, text: 'Not sent (Mister Brush/DND)', createdAt: new Date().toISOString() })
    return
  }
  const customer = data.customers.find((entry) => entry.id === job.customerId)
  if (!customer) return
  const contactId = data.crmLinks?.find((entry) => entry.kind === 'contact' && entry.localId === job.customerId)?.remoteId ?? ''
  const token = process.env.HIGHLEVEL_TOKEN?.trim() ?? ''
  if (!contactId || !token) {
    data.activity.push({ id: uid('act'), jobId: job.id, text: 'Receipt not sent. Customer is not linked to the CRM.', createdAt: new Date().toISOString() })
    return
  }
  let phone = customer.phone?.trim() ?? ''
  let email = customer.email?.trim() ?? ''
  let tags: string[] = []
  let dnd = false
  let checkFailed = false
  try {
    const contactRes = await fetch(`https://services.leadconnectorhq.com/contacts/${encodeURIComponent(contactId)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', Version: '2021-07-28' },
      signal: AbortSignal.timeout(15000),
    })
    if (!contactRes.ok) checkFailed = true
    const contactBody = contactRes.ok ? await contactRes.json().catch(() => ({})) as { contact?: { phone?: string; email?: string; tags?: string[]; dnd?: boolean }; phone?: string; email?: string; tags?: string[]; dnd?: boolean } : {}
    const contact = contactBody.contact ?? contactBody
    if (typeof contact.phone === 'string' && contact.phone.trim()) phone = contact.phone.trim()
    if (typeof contact.email === 'string' && contact.email.trim()) email = contact.email.trim()
    tags = Array.isArray(contact.tags) ? contact.tags.map(String) : []
    dnd = contact.dnd === true
  } catch {
    checkFailed = true
  }
  // If the CRM contact could not be checked, do not risk messaging a Mister Brush customer.
  if (checkFailed) {
    data.activity.push({ id: uid('act'), jobId: job.id, text: 'Receipt not sent. Could not check the CRM contact.', createdAt: new Date().toISOString() })
    return
  }
  if (reviewIsBlocked({ misterBrush: isDnd(job), dnd, tags })) {
    data.activity.push({ id: uid('act'), jobId: job.id, text: 'Not sent (Mister Brush/DND)', createdAt: new Date().toISOString() })
    return
  }
  const canText = phone.replace(/\D/g, '').length >= 10
  const canEmail = email.includes('@') && !email.toLowerCase().includes('enterprisescrowder')
  if (!canText && !canEmail) {
    data.activity.push({ id: uid('act'), jobId: job.id, text: 'Receipt not sent. No phone number or email.', createdAt: new Date().toISOString() })
    return
  }
  const first = customer.name.trim().split(/\s+/)[0] || ''
  const paidTotal = Math.round((payment.amount + (payment.tip || 0) + Math.max(0, payment.surcharge - (payment.surchargeRefunded ?? 0))) * 100) / 100
  const message = `${first ? `Hi ${first},` : 'Hi there,'} we received your card payment of $${paidTotal.toFixed(2)}. Thank you for choosing Express Air Solutions! Questions? Call (470) 470-4078.`
  let texted = false
  let emailed = false
  if (canText) {
    try {
      const response = await fetch('https://services.leadconnectorhq.com/conversations/messages', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
        body: JSON.stringify({ type: 'SMS', contactId, message, fromNumber: '+14704704078', toNumber: phone }),
        signal: AbortSignal.timeout(20000),
      })
      texted = response.ok
    } catch { texted = false }
  }
  if (canEmail) {
    try {
      const response = await fetch('https://services.leadconnectorhq.com/conversations/messages', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
        body: JSON.stringify({ type: 'Email', contactId, emailFrom: BRAND.email, emailTo: email, subject: 'Your Express Air Solutions receipt', html: `<p>${message}</p>` }),
        signal: AbortSignal.timeout(20000),
      })
      emailed = response.ok
    } catch { emailed = false }
  }
  const parts = [canText ? (texted ? 'texted' : 'not texted') : '', canEmail ? (emailed ? 'emailed' : 'not emailed') : ''].filter(Boolean)
  data.activity.push({ id: uid('act'), jobId: job.id, text: `Receipt ${parts.join(' and ')}.`, createdAt: new Date().toISOString() })
}

async function storeRemoteSignature(data: StoreData, job: Job, input: { signerName: string; signedAt: string | null; signerIp: string; signatureDataUrl: string }) {
  // Owner request (Dec 28, 2026): the tech gets a clear in-app notice whenever the customer signs remotely.
  if (!job.remoteSignedAt) {
    const signedAt = input.signedAt || new Date().toISOString()
    job.remoteSignedAt = signedAt
    const customer = data.customers.find((entry) => entry.id === job.customerId)
    const name = customer?.name?.trim() || input.signerName || 'The customer'
    data.activity.push({
      id: uid('act'),
      jobId: job.id,
      text: `✅ ${name} signed the estimate – you can start / take payment`,
      createdAt: signedAt,
    })
  }
  job.paySignName = input.signerName || job.paySignName || 'Signed'
  job.paySignedAt = input.signedAt || job.paySignedAt || new Date().toISOString()
  if (input.signerIp) job.paySignIp = input.signerIp.slice(0, 80)
  const image = input.signatureDataUrl.startsWith('data:image/') && input.signatureDataUrl.length <= 500_000 ? input.signatureDataUrl : ''
  if (image) job.paySignDataUrl = image
  else if (!job.paySignDataUrl) {
    console.info(`Signature image was not available for job ${job.id}. Signed by ${job.paySignName} on ${job.paySignedAt}.`)
    data.activity.push({
      id: uid('act'),
      jobId: job.id,
      text: `Estimate signed by ${job.paySignName}. The signature image was not available, so the invoice will show the name and date.`,
      createdAt: new Date().toISOString(),
    })
  }
  stampSigned(job)
  const estimate = data.estimates.find((entry) => entry.jobId === job.id)
  if (estimate) {
    estimate.status = 'signed'
    estimate.signatureName = job.paySignName
    estimate.signedAt = job.paySignedAt
    if (image) estimate.signatureDataUrl = image
  }
}

function stampSigned(job: Job) {
  if (job.signedTotal == null) job.signedTotal = jobPrice(job)
  if (!Array.isArray(job.originalLines) || job.originalLines.length === 0) {
    job.originalLines = job.lines.map((line) => ({
      name: line.name,
      description: line.description ?? '',
      quantity: line.quantity || 1,
      price: line.price,
    }))
  }
}

function historyEntry(detail: string) {
  const viewer = currentViewer()
  return {
    at: new Date().toISOString(),
    actor: viewer?.name ?? 'Sample demo',
    role: viewer?.role ?? 'demo',
    detail,
  }
}


function estimateItemsKey(job: Job): string {
  const extra = job as unknown as Record<string, unknown>
  return JSON.stringify({
    lines: (job.lines ?? []).map((line) => {
      const item = line as unknown as Record<string, unknown>
      return [
        line.name ?? '',
        line.description ?? '',
        Math.round((Number(line.price) || 0) * 100),
        lineQuantity(line),
        Number(item.discount) || 0,
      ]
    }),
    discount: Number(extra.discount) || 0,
    discountAmount: Number(extra.discountAmount) || 0,
    discountPercent: Number(extra.discountPercent) || 0,
  })
}

function estimateLinkSigned(job: Job, data: StoreData): boolean {
  return signedJob(job, data) || Boolean(job.remoteSignedAt || job.paySignedAt)
}

function estimateLinkIdentity(kind: 'token' | 'number', value: string): string {
  return kind + ':' + createHash('sha256').update(value).digest('hex')
}

function supersededEstimateLink(data: StoreData, token = '', number = ''): boolean {
  const old = data.supersededEstimateLinks ?? []
  if (!old.length) return false
  return Boolean(
    (token && old.includes(estimateLinkIdentity('token', token)))
    || (number && old.includes(estimateLinkIdentity('number', number))),
  )
}

function recordSupersededEstimateLink(data: StoreData, jobId: string, link: { token: string; id: string; number: string }) {
  if (!Array.isArray(data.supersededEstimateLinks)) data.supersededEstimateLinks = []
  for (const [kind, value] of [['token', link.token], ['number', link.number]] as const) {
    if (!value) continue
    const key = estimateLinkIdentity(kind, value)
    if (!data.supersededEstimateLinks.includes(key)) data.supersededEstimateLinks.push(key)
  }
  const number = link.number || link.id
  data.activity.push({
    id: uid('act'),
    jobId,
    text: 'Signing link' + (number ? ' ' + number : '') + ' was for the old items; a new one will be made on the next send',
    createdAt: new Date().toISOString(),
  })
}

type EstimateLinkSnapshot = {
  key: string
  token: string
  url: string
  id: string
  number: string
  signed: boolean
}

function snapshotEstimateLink(data: StoreData, job: Job): EstimateLinkSnapshot | null {
  if (!(job.estimateSignToken || job.estimateSignUrl || job.estimateRemoteId)) return null
  return {
    key: estimateItemsKey(job),
    token: job.estimateSignToken ?? '',
    url: job.estimateSignUrl ?? '',
    id: job.estimateRemoteId ?? '',
    number: job.estimateRemoteNumber ?? '',
    signed: estimateLinkSigned(job, data),
  }
}

function snapshotEstimateLinks(data: StoreData): Map<string, EstimateLinkSnapshot> {
  const before = new Map<string, EstimateLinkSnapshot>()
  for (const job of data.jobs ?? []) {
    const snapshot = snapshotEstimateLink(data, job)
    if (snapshot && !snapshot.signed) before.set(job.id, snapshot)
  }
  return before
}

/** An unsigned signing link holds the items it was created with. Editing them needs a fresh link. */
function clearChangedEstimateLink(data: StoreData, job: Job, before: EstimateLinkSnapshot | null | undefined): boolean {
  if (!before || before.signed || estimateLinkSigned(job, data)) return false
  if ((job.estimateSignToken ?? '') !== before.token || (job.estimateSignUrl ?? '') !== before.url
      || (job.estimateRemoteId ?? '') !== before.id) return false
  if (estimateItemsKey(job) === before.key) return false
  recordSupersededEstimateLink(data, job.id, before)
  job.estimateSignToken = ''
  job.estimateSignUrl = ''
  job.estimateRemoteId = ''
  job.estimateRemoteNumber = ''
  job.estimateRemoteStatus = ''
  delete job.estimateSignCreatedAt
  return true
}

function clearChangedEstimateLinks(data: StoreData, before: Map<string, EstimateLinkSnapshot>) {
  if (!before.size) return
  for (const job of data.jobs ?? []) clearChangedEstimateLink(data, job, before.get(job.id))
}

function discardStaleSentLink(data: StoreData, live: Job, remote: { token: string; id: string; number: string; itemsKey?: string }): boolean {
  if (estimateLinkSigned(live, data)) return false
  if (supersededEstimateLink(data, remote.token, '')) return true
  if (remote.itemsKey === undefined || remote.itemsKey === estimateItemsKey(live)) return false
  recordSupersededEstimateLink(data, live.id, remote)
  return true
}

function syncDraftEstimate(data: StoreData, job: Job) {
  const estimate = data.estimates.find((entry) => entry.jobId === job.id && entry.status !== 'signed')
    ?? data.estimates.find((entry) => entry.customerId === job.customerId && entry.jobId == null && entry.status !== 'signed')
  if (!estimate) {
    if (job.lines.length === 0) return
    data.estimates.push({
      id: uid('est'),
      customerId: job.customerId,
      techId: job.techId,
      status: 'draft',
      lines: job.lines.map((line) => ({ id: line.id, name: line.name, price: line.price, quantity: line.quantity || 1 })),
      note: '',
      signatureName: '',
      signatureDataUrl: '',
      signedAt: null,
      createdAt: new Date().toISOString(),
      jobId: job.id,
    })
    return
  }
  estimate.lines = job.lines.map((line) => ({ id: line.id, name: line.name, price: line.price, quantity: line.quantity || 1 }))
  estimate.jobId = job.id
}

function reopenIfSettled(data: StoreData, job: Job) {
  const money = jobMoney(data, job)
  if (job.status === 'completed' || money.state === 'paid') {
    job.status = 'started'
    job.completedAt = null
    data.activity.push({
      id: uid('act'),
      jobId: job.id,
      text: 'Job reopened for added items. The new balance needs a signed change order before it can be collected.',
      createdAt: new Date().toISOString(),
    })
  }
}

function lastReopenAt(data: StoreData, jobId: string) {
  const rows = data.activity.filter((entry) => entry.jobId === jobId && /reopened/i.test(entry.text))
  return rows.at(-1)?.createdAt ?? ''
}

/** True when this completion was already written after the latest reopen. */
function completionAlreadyRecorded(data: StoreData, jobId: string) {
  const since = lastReopenAt(data, jobId)
  const noted = data.activity.some((entry) => entry.jobId === jobId && /marked completed/i.test(entry.text) && entry.createdAt >= since)
  const posted = (data.crmOutbox ?? []).some((entry) => entry.jobId === jobId && entry.kind === 'job_completed' && entry.createdAt >= since)
  return noted || posted
}

/** A started job whose balance is paid is finished, so the review request can go out. */
async function completeIfPaid(data: StoreData, job: Job, text: string) {
  if (job.status === 'completed') return false
  if (job.status !== 'started') return false
  if (pendingChangeOrder(data, job.id)) return false
  if (jobMoney(data, job).state !== 'paid') return false
  const at = new Date().toISOString()
  if (completionAlreadyRecorded(data, job.id)) {
    job.status = 'completed'
    job.completedAt = job.completedAt ?? at
    job.updatedAt = at
    return false
  }
  job.status = 'completed'
  job.completedAt = job.completedAt ?? at
  job.updatedAt = at
  Object.assign(job, actorStamp())
  if (job.techId && !settledOutsideApp(job, data)) {
    const tech = data.techs.find((entry) => entry.id === job.techId)
    if (tech) job.payTerms = termsFor(tech, nyDateISO())
  }
  data.activity.push({ id: uid('act'), jobId: job.id, text, createdAt: at })
  await queueCrm(data, {
    kind: 'job_completed',
    jobId: job.id,
    summary: 'Job marked completed.',
    customerContact: customerContactFor(job),
  })
  return true
}

async function backfillPaidStartedJobs(data: StoreData) {
  let changed = false
  for (const job of data.jobs) {
    const before = job.status
    const done = await completeIfPaid(data, job, 'Paid job marked completed.')
    if (done || job.status !== before) changed = true
  }
  return changed
}

function methodLabel(method: PayMethod): string {
  if (method === 'tap_to_pay') return 'Tap to Pay (test)'
  if (method === 'apple_pay') return 'Apple Pay (test)'
  if (method === 'google_pay') return 'Google Pay (test)'
  if (method === 'zelle') return 'Zelle'
  if (method === 'cash') return 'Cash'
  if (method === 'ach') return 'US bank account (test)'
  if (method === 'klarna') return 'Klarna (test)'
  if (method === 'affirm') return 'Affirm (test)'
  if (method === 'cash_app') return 'Cash App Pay (test)'
  if (method === 'amazon_pay') return 'Amazon Pay (test)'
  if (method === 'crypto') return 'Crypto (test)'
  if (method === 'link') return 'Link (test)'
  return 'Card (test)'
}

const LINK_METHODS: PayMethod[] = ['card', 'apple_pay', 'google_pay', 'zelle', 'affirm', 'klarna', 'amazon_pay']
const CARD_METHODS: PayMethod[] = ['card', 'apple_pay', 'google_pay']

function fundingOf(value: unknown): CardFunding {
  if (value === 'credit' || value === 'debit' || value === 'prepaid') return value
  return 'unknown'
}

function centsOrUndef(value: unknown): number | undefined {
  if (value == null || value === '') return undefined
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(n) || n < 0) return undefined
  return n
}

function tapChoice(value: unknown): TapCardChoice {
  if (value === 'credit' || value === 'debit' || value === 'prepaid' || value === 'unknown') return value
  throw new HttpError(400, 'Pick credit, debit, prepaid, or skip the card choice.')
}

function tapReturnStatus(input: Record<string, unknown>): 'success' | 'error' | 'cancelled' | '' {
  const status = text(input.status, 20).toLowerCase()
  if (status === 'success' || status === 'error' || status === 'cancelled') return status
  if (input.cancelled === true || input.cancelled === 'true') return 'cancelled'
  if (input.success === true || input.success === 'true') return 'success'
  if (text(input.error, 200) || text(input['error[message]'], 200)) return 'error'
  return ''
}

function tapErrorMessage(input: Record<string, unknown>): string {
  const detail = text(input.error, 180) || text(input['error[message]'], 180)
  return detail ? `Tap to Pay did not finish: ${detail}` : 'Tap to Pay did not finish. Nothing was marked paid.'
}

function findTapAttempt(data: StoreData, jobId: string, nonce: string) {
  if (!Array.isArray(data.tapAttempts)) data.tapAttempts = []
  const attempt = data.tapAttempts.find((entry) => entry.nonce === nonce && entry.jobId === jobId)
  if (!attempt) throw new HttpError(400, 'That Tap to Pay return does not match a started payment.')
  return attempt
}

function tapSuccessPayload(data: StoreData, jobId: string, paymentRef: string, already: boolean) {
  const payment = data.payments.find((entry) => entry.reference === paymentRef && entry.jobId === jobId)
    ?? [...data.payments].reverse().find((entry) => entry.jobId === jobId && entry.method === 'tap_to_pay' && entry.status === 'succeeded')
  const invoice = payment ? (data.invoices ?? []).find((entry) => entry.paymentId === payment.id) : undefined
  return {
    status: 'success' as const,
    jobId,
    paid: true as const,
    already,
    message: already ? 'This Tap to Pay was already recorded.' : 'Tap to Pay is recorded. The invoice is ready.',
    payment: payment ? clone(payment) : null,
    invoiceId: invoice?.id ?? null,
  }
}


function issueInvoice(data: StoreData, payment: Payment) {
  if (payment.status !== 'succeeded') return
  if (!Array.isArray(data.invoices)) data.invoices = []
  if (data.invoices.some((row) => row.paymentId === payment.id)) return
  const job = data.jobs.find((entry) => entry.id === payment.jobId)
  const customer = job ? data.customers.find((entry) => entry.id === job.customerId) : undefined
  if (!job || !customer) return
  const dnd = isDnd(job)
  const preview = dnd
    ? `Invoice ${payment.reference} is saved in the app. Mister Brush jobs are do-not-disturb, so it would not be texted or emailed.`
    : `Would be texted and emailed to the customer. Nothing was sent. Questions: ${BRAND.phone} or ${BRAND.email}.`
  const invoice: Invoice = {
    id: uid('inv'),
    jobId: job.id,
    paymentId: payment.id,
    number: jobCode(job),
    customerName: customer.name,
    lines: job.lines.map((line) => ({ name: line.name, price: lineAmount(line) })),
    balance: payment.amount,
    surcharge: payment.surcharge,
    surchargePercent: payment.surchargePercent,
    tip: payment.tip,
    total: round2(payment.amount + payment.surcharge + payment.tip),
    method: payment.method,
    last4: payment.last4,
    signatureName: job.paySignName,
    signatureDataUrl: job.paySignDataUrl,
    signedAt: job.paySignedAt,
    delivery: dnd ? 'suppressed' : 'would_send',
    preview,
    createdAt: new Date().toISOString(),
    ...actorStamp(),
  }
  data.invoices.push(invoice)
  data.activity.push({
    id: uid('act'),
    jobId: job.id,
    text: preview,
    createdAt: invoice.createdAt,
  })
}

function must<T>(value: T | undefined, message: string): T {
  if (!value) throw new HttpError(404, message)
  return value
}

function amountOf(value: unknown, label = 'Amount'): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || n <= 0 || n > 20000) {
    throw new HttpError(400, `${label} needs to be between $0.01 and $20,000.`)
  }
  return round2(n)
}

function linePriceOf(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || n < 0 || (n > 0 && n < 1) || n > 20000) {
    throw new HttpError(400, 'Line price needs to be $0 or between $1 and $20,000.')
  }
  return round2(n)
}

function tipOf(value: unknown): number {
  if (value == null || value === '') return 0
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || n < 0 || n > 5000) throw new HttpError(400, 'Tip looks off.')
  return round2(n)
}

function text(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max)
}

/** Dispatcher creates catalog jobs at catalog prices and custom items that the owner or technician prices later. Never marks Mister Brush. */
function dispatcherNewJobInput(input: Record<string, unknown>): Record<string, unknown> {
  const lines = Array.isArray(input.lines) ? input.lines as { catalogId?: unknown; quantity?: unknown }[] : []
  const custom = input.customItems === undefined ? [] : input.customItems
  if (!Array.isArray(custom) || custom.length > 20) throw new HttpError(400, 'Add up to 20 custom items.')
  const customItems = custom.map((raw) => {
    const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const name = text(item.name, 80)
    if (!name) throw new HttpError(400, 'Enter a name for each custom item.')
    const quantity = Number(item.quantity ?? 1)
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) throw new HttpError(400, 'Quantity needs to be a whole number from 1 to 999.')
    return {
      catalogId: null,
      name,
      description: text(item.description, 1000),
      quantity,
      price: 0,
      partsMaterials: false,
    }
  })
  const catalogIds = Array.isArray(input.catalogIds)
    ? input.catalogIds.map((id) => String(id))
    : lines.map((line) => (line.catalogId ? String(line.catalogId) : ''))
  if ((catalogIds.length === 0 && customItems.length === 0) || catalogIds.some((id) => !id)) throw new HttpError(400, 'Pick at least one service from the list.')
  return {
    customerId: input.customerId,
    date: input.date,
    start: input.start,
    end: input.end,
    techId: input.techId,
    customerNotes: input.customerNotes,
    officeNotes: input.officeNotes,
    status: 'scheduled',
    source: 'direct',
    catalogIds,
    ...(customItems.length ? { customItems } : {}),
  }
}

function unpricedCustomItem(job: Job): JobLine | undefined {
  return job.lines.find((line) => job.unpricedCustomLineIds?.includes(line.id) && line.price === 0)
}

/** Dispatcher edits the schedule, the technician, the customer, and notes. Prices and services stay with the office. */
function dispatcherJobPatch(input: Record<string, unknown>): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  for (const key of ['techId', 'date', 'start', 'end', 'customerId', 'customerNotes', 'officeNotes']) {
    if (input[key] !== undefined) patch[key] = input[key]
  }
  return patch
}

function minutesBetween(start: string, end: string) {
  const [startHour, startMinute] = start.split(':').map(Number)
  const [endHour, endMinute] = end.split(':').map(Number)
  return Math.max(30, (endHour * 60 + endMinute) - (startHour * 60 + startMinute))
}

function addMinutes(start: string, minutes: number) {
  const [hour, minute] = start.split(':').map(Number)
  const total = hour * 60 + minute + minutes
  const nextHour = Math.floor(total / 60) % 24
  const nextMinute = total % 60
  return `${String(nextHour).padStart(2, '0')}:${String(nextMinute).padStart(2, '0')}`
}

function checklistFrom(labels: string[]): ChecklistItem[] {
  return labels.map((label, index) => ({ id: `chk_${index}_${randomBytes(2).toString('hex')}`, label, done: false }))
}

function assertBalance(data: StoreData, job: Job, amount: number) {
  const money = jobMoney(data, job)
  if (amount - money.balance > 0.001) {
    throw new HttpError(400, 'That amount is higher than the balance. Put extra in the tip field.')
  }
}

function assertNoCardFields(body: Record<string, unknown>) {
  for (const key of ['number', 'pan', 'cvc', 'cvv', 'cardNumber']) {
    if (key in body && body[key]) throw new HttpError(400, 'Do not send a full card number. This demo only stores a test result.')
  }
}

function ensureCollections(data: StoreData): boolean {
  let changed = false
  if (!Array.isArray(data.crmOutbox)) {
    data.crmOutbox = []
    changed = true
  }
  if (!Array.isArray(data.users)) {
    data.users = []
    changed = true
  }
  if (!Array.isArray(data.sessions)) {
    data.sessions = []
    changed = true
  }
  if (!Array.isArray(data.auditLog)) {
    data.auditLog = []
    changed = true
  }
  if (!Array.isArray(data.tapTestLog)) {
    data.tapTestLog = []
    changed = true
  }
  if (!Array.isArray(data.problemReports)) {
    data.problemReports = []
    changed = true
  }
  if (!Array.isArray(data.errorLog)) {
    data.errorLog = []
    changed = true
  }
  if (!Array.isArray(data.calendarOutbox)) {
    data.calendarOutbox = []
    changed = true
  }
  if (!Array.isArray(data.invoices)) {
    data.invoices = []
    changed = true
  }
  if (!Array.isArray(data.unmatchedPayments)) {
    data.unmatchedPayments = []
    changed = true
  }
  if (!Array.isArray(data.processedStripeIds)) {
    data.processedStripeIds = []
    changed = true
  }
  if (!Array.isArray(data.documentSends)) {
    data.documentSends = []
    changed = true
  }
  if (!Array.isArray(data.changeOrders)) {
    data.changeOrders = []
    changed = true
  }
  if (!Array.isArray(data.timeEntries)) {
    data.timeEntries = []
    changed = true
  }
  for (const item of [
    { id: 'cat_uv', name: 'UV light', category: 'Add-ons/Materials', description: 'Supply and install a UV light at the indoor coil. Coil access is confirmed, the light is mounted and powered, and the customer is shown the install.', price: 249, checklist: ['Confirm the coil access', 'Install the UV light', 'Show the customer', 'Photos'] },
    { id: 'cat_coil', name: 'AC coil cleaning', category: 'Air', description: 'Clean the indoor evaporator coil. Coil access is opened, the coil is cleaned, the drain is checked, and photos are taken of the coil before and after.', price: 159, checklist: ['Open the coil access', 'Clean the coil', 'Check the drain', 'Photos'] },
  ]) {
    if (!data.catalog.some((entry) => entry.id === item.id)) {
      data.catalog.push({ ...item, active: true, unit: 'job', sortOrder: data.catalog.length + 1, sample: true })
      changed = true
    }
  }
  if (sampleDataOn() && refreshSampleEstimateContent(data)) changed = true
  if (!data.settings.documentMessage) {
    data.settings.documentMessage = DEFAULT_DOCUMENT_MESSAGE
  }
  if (typeof data.settings.cardSurchargePercent !== 'number') {
    data.settings.cardSurchargePercent = 0
  }
  if (typeof data.settings.payOverTimeMinimum !== 'number') {
    data.settings.payOverTimeMinimum = 500
  }
  if (!data.settings.payoutWeekday) {
    data.settings.payoutWeekday = 'monday'
  }
  if (data.settings.tapToPayProvider !== 'payment_for_stripe' && data.settings.tapToPayProvider !== 'stripe_dashboard' && data.settings.tapToPayProvider !== 'stripe_terminal') {
    data.settings.tapToPayProvider = 'stripe_terminal'
  }
  if (!Array.isArray(data.tapAttempts)) {
    data.tapAttempts = []
    changed = true
  }
  if (!Array.isArray(data.surchargeRefunds)) {
    data.surchargeRefunds = []
    changed = true
  }
  if (!Array.isArray(data.cashHandoffs)) {
    data.cashHandoffs = []
    changed = true
  }
  if (!Array.isArray(data.payoutWeeks)) {
    data.payoutWeeks = []
    changed = true
  }
  if (sampleDataOn()) {
    for (const tech of data.techs) {
      if ((tech.id === 'tech_alicia' && tech.commissionRate === 0.28) || (tech.id === 'tech_devin' && tech.commissionRate === 0.25)) {
        tech.commissionRate = 0.3
        changed = true
      }
    }
    for (const job of data.jobs) {
      if (job.payTerms && ((job.techId === 'tech_alicia' && job.payTerms.commissionRate === 0.28) || (job.techId === 'tech_devin' && job.payTerms.commissionRate === 0.25))) {
        job.payTerms.commissionRate = 0.3
        changed = true
      }
    }
  }
  for (const job of data.jobs) {
    if (typeof job.paySignName !== 'string') {
      job.paySignName = ''
      job.paySignDataUrl = ''
      job.paySignedAt = null
    }
    if (typeof job.paySignIp !== 'string') {
      job.paySignIp = ''
    }
    if (job.onMyWaySentAt === undefined) {
      job.onMyWaySentAt = null
    }
    if (typeof job.onMyWayTexted !== 'boolean') {
      job.onMyWayTexted = false
    }
    if (typeof job.onMyWayEmailed !== 'boolean') {
      job.onMyWayEmailed = false
    }
    if (typeof job.onMyWayTextSkip !== 'string') {
      job.onMyWayTextSkip = ''
    }
    if (typeof job.onMyWayEmailSkip !== 'string') {
      job.onMyWayEmailSkip = ''
    }
    if (job.arrivedAt === undefined) {
      job.arrivedAt = null
    }
    if (job.completedAt === undefined) {
      job.completedAt = job.status === 'completed' ? (job.updatedAt || job.createdAt) : null
    }
    if (typeof job.estimateSignToken !== 'string') {
      job.estimateSignToken = ''
      job.estimateSignUrl = ''
      job.estimateRemoteId = ''
      job.estimateRemoteNumber = ''
      job.estimateRemoteStatus = ''
    }
  }
  for (const payment of data.payments) {
    if (typeof payment.surcharge !== 'number') {
      payment.surcharge = 0
      payment.surchargePercent = 0
    }
    if (typeof payment.recordedByName !== 'string') {
      payment.recordedByName = 'Sample demo'
      payment.recordedByUserId = null
    }
  }
  if (!Array.isArray(data.googleAllowlist)) { data.googleAllowlist = []; changed = true }
  if (!Array.isArray(data.payRuleLog)) { data.payRuleLog = []; changed = true }
  if (!Array.isArray(data.zipMoves)) { data.zipMoves = []; changed = true }
  if (!Array.isArray(data.crmLinks)) { data.crmLinks = []; changed = true }
  if (!Array.isArray(data.processedWebhooks)) { data.processedWebhooks = []; changed = true }
  if (!Array.isArray(data.syncPlan)) { data.syncPlan = []; changed = true }
  for (const [index, item] of data.catalog.entries()) {
    if (!item.unit) { item.unit = 'job' }
    if (!item.sortOrder) { item.sortOrder = index + 1 }
    if (typeof item.sample !== 'boolean') { item.sample = true }
  }
  for (const tech of data.techs) {
    if (tech.payMode !== 'flat' && tech.payMode !== 'percent' && tech.payMode !== 'percent_after_materials') { tech.payMode = 'percent' }
    if (!tech.flatByItem) { tech.flatByItem = {} }
    if (typeof tech.tipsEnabled !== 'boolean') { tech.tipsEnabled = true }
    if (!tech.tipSplit) { tech.tipSplit = 'tech' }
    if (typeof tech.tipTechShare !== 'number') { tech.tipTechShare = 1 }
    if (!Array.isArray(tech.areas)) { tech.areas = [] }
    const zips = tech.areas.filter((area) => area.kind === 'zip' && /^\d{5}$/.test(area.value))
    if (zips.length !== tech.areas.length) { tech.areas = zips; changed = true }
  }
  for (const job of data.jobs) {
    if (typeof job.recordedByName !== 'string') {
      job.recordedByName = 'Sample demo'
      job.recordedByUserId = null
    }
    if (!job.updatedAt) { job.updatedAt = job.createdAt }
    if (job.payTerms === undefined) { job.payTerms = null }
    if (settledOutsideApp(job, data)) {
      if (job.payTerms) { job.payTerms = null; changed = true }
    } else if (job.status === 'completed' && job.techId && !job.payTerms) {
      const tech = data.techs.find((entry) => entry.id === job.techId)
      if (tech) { job.payTerms = termsFor(tech, job.date); changed = true }
    }
    for (const line of job.lines) {
      if (typeof line.quantity !== 'number') { line.quantity = 1 }
      if (!line.unit) { line.unit = 'job' }
      if (line.standardPrice === undefined) { line.standardPrice = line.catalogId ? line.price : null }
      if (typeof line.changedFromStandard !== 'boolean') {
        line.changedFromStandard = !line.catalogId || (line.standardPrice != null && line.price !== line.standardPrice)
      }
      if (typeof line.partsMaterials !== 'boolean') {
        const item = line.catalogId ? data.catalog.find((entry) => entry.id === line.catalogId) : undefined
        line.partsMaterials = isMaterialsCategory(item?.category)
      }
      if (typeof line.description !== 'string') {
        line.description = ''
      }
    }
    if (job.signedTotal === undefined) { job.signedTotal = null }
    if (!Array.isArray(job.originalLines)) { job.originalLines = [] }
    if (signedJob(job, data) && (job.signedTotal == null || job.originalLines.length === 0)) {
      stampSigned(job)
      changed = true
    }
  }
  for (const photo of data.photos) {
    if (typeof photo.recordedByName !== 'string') {
      photo.recordedByName = 'Sample demo'
      photo.recordedByUserId = null
    }
  }
  for (const invoice of data.invoices ?? []) {
    if (typeof invoice.recordedByName !== 'string') {
      invoice.recordedByName = 'Sample demo'
      invoice.recordedByUserId = null
    }
  }
  for (const entry of data.auditLog) {
    if (entry.userId === undefined) { entry.userId = null }
  }
  for (const user of data.users) {
    if (user.nameConfirmed === undefined) { user.nameConfirmed = true }
  }
  if (!data.settings.reviewUrl || data.settings.reviewUrl.includes('example.com')) {
    data.settings.reviewUrl = REVIEW_URL
    changed = true
  }
  if (sampleDataOn()) {
    for (const tech of data.techs) {
      const home = SAMPLE_HOMES[tech.id]
      if (!home) continue
      if (tech.homeAddress && validCoords(Number(tech.homeLat), Number(tech.homeLng))) continue
      tech.homeAddress = home.homeAddress
      tech.homeLat = home.homeLat
      tech.homeLng = home.homeLng
      changed = true
    }
  }
  return changed
}

function withoutSecrets(data: StoreData): StoreData {
  const viewer = currentViewer()
  return {
    ...data,
    users: [],
    sessions: [],
    auditLog: !viewer || viewer.role === 'owner' ? (data.auditLog ?? []) : [],
    tapAttempts: [],
  }
}

function requireTapTestAccess() {
  const plan = authPlan()
  if (plan.mode === 'demo' || currentViewer()) return
  throw new AccessError(401, 'Sign in is required.')
}

function techMatches(data: StoreData, email: string, name: string) {
  const needle = name.trim().toLowerCase()
  const local = email.split('@')[0]?.replace(/[^a-z0-9]/g, '') ?? ''
  const linked = new Set((data.googleAllowlist ?? []).filter((entry) => entry.email === email && entry.techId).map((entry) => entry.techId))
  return data.techs
    .filter((tech) => {
      if (linked.has(tech.id)) return true
      if (needle && tech.name.trim().toLowerCase() === needle) return true
      if (local && tech.id === `tech_${local.slice(0, 24)}`) return true
      return false
    })
    .map((tech) => ({
      id: tech.id,
      name: tech.name,
      active: tech.active,
      jobs: data.jobs.filter((job) => job.techId === tech.id).length,
    }))
}

function audit(data: StoreData, action: AuditEntry['action'], detail: string) {
  if (!Array.isArray(data.auditLog)) data.auditLog = []
  const viewer = currentViewer()
  data.auditLog.push({
    id: uid('aud'),
    at: new Date().toISOString(),
    actor: viewer?.name ?? 'Sample demo',
    role: viewer?.role ?? 'demo',
    action,
    detail,
    userId: viewer?.userId ?? null,
  })
}

function actorStamp() {
  const viewer = currentViewer()
  return {
    recordedByName: viewer?.name?.trim() || (viewer ? 'Signed in' : 'Sample demo'),
    recordedByUserId: viewer?.userId ?? null,
  }
}

function viewerForGoogleEmail(data: StoreData, email: string, createUser = false) {
  const owner = ownerGoogleEmails().includes(email)
  const allowed = data.googleAllowlist.find((entry) => entry.email === email && entry.active)
  if (!owner && !allowed) return null
  const role = owner ? 'owner' as const : allowed!.role
  const techId = owner
    ? (data.techs.some((tech) => tech.id === OWNER_TECH_ID) ? OWNER_TECH_ID : (allowed?.techId ?? null))
    : (allowed?.techId ?? null)
  const name = (data.users.find((entry) => entry.username === email)?.name || allowed?.name || (owner ? 'Mr. Crowder' : email)).trim()
  let user = data.users.find((entry) => entry.username === email)
  if (!user && createUser) {
    user = {
      id: uid('user'),
      username: email,
      name,
      role,
      techId,
      passwordHash: '',
      passwordSalt: '',
      active: true,
      nameConfirmed: role !== 'technician' || name.split(/\s+/).length >= 2,
    }
    data.users.push(user)
  }
  if (!user) return null
  if (createUser) {
    user.active = true
    user.role = role
    user.techId = techId
    if (!user.name) user.name = name
  } else if (!user.active) {
    return null
  }
  return { role, techId: user.techId ?? techId, name: user.name || name, userId: user.id }
}

function assignZips(data: StoreData, techId: string, zips: string[]) {
  const viewer = currentViewer()
  const now = new Date().toISOString()
  if (!Array.isArray(data.zipMoves)) data.zipMoves = []
  for (const zip of zips) {
    for (const other of data.techs) {
      if (other.id === techId) continue
      if (!other.areas.some((area) => area.value === zip)) continue
      other.areas = other.areas.filter((area) => area.value !== zip)
      data.zipMoves.push({
        id: uid('zip'),
        zip,
        fromTechId: other.id,
        toTechId: techId,
        at: now,
        actor: viewer?.name ?? 'Sample demo',
        actorUserId: viewer?.userId ?? null,
      })
      audit(data, 'pay_rule', `ZIP ${zip} moved from ${other.name} to ${data.techs.find((tech) => tech.id === techId)?.name ?? techId}.`)
    }
  }
  const tech = data.techs.find((entry) => entry.id === techId)
  if (!tech) return
  const previous = new Set(tech.areas.map((area) => area.value))
  tech.areas = zips.map((zip) => ({ id: uid('area'), kind: 'zip' as const, value: zip }))
  for (const zip of zips) {
    if (previous.has(zip)) continue
    const alreadyLogged = data.zipMoves.some((move) => move.zip === zip && move.toTechId === techId && move.at === now)
    if (alreadyLogged) continue
    data.zipMoves.push({
      id: uid('zip'),
      zip,
      fromTechId: null,
      toTechId: techId,
      at: now,
      actor: viewer?.name ?? 'Sample demo',
      actorUserId: viewer?.userId ?? null,
    })
  }
}

function termsFor(tech: Tech, effectiveDate: string): PayTerms {
  return {
    mode: tech.payMode === 'flat' || tech.payMode === 'percent_after_materials' ? tech.payMode : 'percent',
    commissionRate: tech.commissionRate,
    flatByItem: { ...(tech.flatByItem ?? {}) },
    tipsEnabled: tech.tipsEnabled !== false,
    tipSplit: tech.tipSplit ?? 'tech',
    tipTechShare: tech.tipTechShare ?? 1,
    effectiveDate,
  }
}

async function noteCalendar(data: StoreData, job: { id: string; date: string; start: string; end: string; customerId: string }, action: 'create' | 'update') {
  const customer = data.customers.find((entry) => entry.id === job.customerId)
  const title = customer?.name ?? 'Job'
  await googleCalendar.upsertJobEvent({ jobId: job.id, title, date: job.date, start: job.start, end: job.end })
  if (!Array.isArray(data.calendarOutbox)) data.calendarOutbox = []
  data.calendarOutbox.push({
    id: uid('cal'),
    jobId: job.id,
    action,
    title,
    date: job.date,
    start: job.start,
    end: job.end,
    mode: 'dry_run',
    createdAt: new Date().toISOString(),
  })
}

// ---- Automatic pay link after signing (owner approval, Dec 30, 2026 4:02 PM ET) ----

function jobSignedForAutoPay(job: Job): boolean {
  if (job.paySignName === 'Signed in CRM') return false
  return Boolean((job.paySignedAt && job.paySignName) || job.remoteSignedAt || job.estimateRemoteStatus === 'approved')
}

function signedJobIdsForAutoPay(data: StoreData): Set<string> {
  return new Set((data.jobs ?? []).filter(jobSignedForAutoPay).map((job) => job.id))
}

function autoPayKeysForJob(job: Job): string[] {
  const keys = [`job:${job.id}`]
  if (job.estimateRemoteNumber) keys.push(`est:${job.estimateRemoteNumber}`)
  if (job.estimateSignToken) keys.push(`tok:${job.estimateSignToken}`)
  return keys
}

function autoPayRecords(data: StoreData) {
  if (!data.autoPayLink) data.autoPayLink = {}
  if (!data.autoPayLink.records) data.autoPayLink.records = {}
  return data.autoPayLink.records
}

/**
 * Runs inside every save. Once the automation is armed (autoPayLink.since set at startup),
 * any job that just became signed gets one claimed record. The claim is saved together with
 * the signature, so later polls, edits or restarts never send it twice.
 */
function queueAutoPayLinksForNewlySigned(data: StoreData, before: Set<string>) {
  const since = data.autoPayLink?.since
  if (!since) return
  const sinceMs = Date.parse(since)
  for (const job of data.jobs ?? []) {
    if (before.has(job.id) || !jobSignedForAutoPay(job)) continue
    const records = autoPayRecords(data)
    const keys = autoPayKeysForJob(job)
    if (keys.some((key) => records[key])) continue
    const signedAt = job.remoteSignedAt || job.paySignedAt || ''
    const signedMs = Date.parse(signedAt)
    const now = new Date().toISOString()
    const record: AutoPayLinkRecord = {
      key: keys[0],
      jobId: job.id,
      estimateNumber: job.estimateRemoteNumber || '',
      status: 'claimed',
      detail: '',
      claimedAt: now,
    }
    if (Number.isFinite(signedMs) && Number.isFinite(sinceMs) && signedMs < sinceMs) {
      record.status = 'baseline'
      record.detail = 'Signed before the automatic pay link was turned on.'
      record.finishedAt = now
    }
    for (const key of keys) records[key] = record
  }
}

function autoPayOrigin(env: NodeJS.ProcessEnv = process.env) {
  return (env.APP_BASE_URL?.trim() || env.RENDER_EXTERNAL_URL?.trim() || 'https://eas-field-app-pilot.onrender.com').replace(/\/$/, '')
}

function remoteEstimateHasJob(data: StoreData, token: string, number: string): boolean {
  return data.jobs.some((job) => (token && job.estimateSignToken === token) || (number && job.estimateRemoteNumber === number))
}

function createPayOnlyJob(data: StoreData, input: {
  token: string
  number: string
  remoteId: string
  details: RemoteEstimateDetails
  contactId: string
  signedAt: string
  signerName: string
  signatureDataUrl: string
  misterBrush: boolean
}): Job {
  const { details } = input
  const now = new Date().toISOString()
  let customer = input.contactId
    ? data.customers.find((entry) => data.crmLinks?.some((link) => link.kind === 'contact' && link.remoteId === input.contactId && link.localId === entry.id))
    : undefined
  const addressParts = details.serviceAddress.split(',').map((part) => part.trim())
  if (!customer) {
    customer = {
      id: uid('cus'),
      name: details.customerName || 'Customer',
      phone: details.customerPhone,
      email: details.customerEmail.toLowerCase().includes('enterprisescrowder') ? '' : details.customerEmail,
      line1: addressParts[0] ?? '',
      city: addressParts[1] ?? '',
      state: (addressParts[2] ?? '').split(/\s+/)[0] ?? '',
      zip: (addressParts[2] ?? '').split(/\s+/)[1] ?? '',
      neighborhood: '',
      lat: 0,
      lng: 0,
      notes: '',
    }
    data.customers.push(customer)
    if (input.contactId) {
      if (!data.crmLinks) data.crmLinks = []
      data.crmLinks.push({ kind: 'contact', localId: customer.id, remoteId: input.contactId, updatedAt: now })
    }
  } else {
    if (!customer.phone && details.customerPhone) customer.phone = details.customerPhone
    if (!customer.email && details.customerEmail && !details.customerEmail.toLowerCase().includes('enterprisescrowder')) customer.email = details.customerEmail
  }
  const jobId = uid('payonly')
  const lines: Job['lines'] = details.lineItems.map((item) => ({
    id: uid('line'),
    catalogId: null,
    name: item.description || 'Service',
    description: item.explanation || '',
    price: round2(item.unitPriceCents / 100),
    quantity: item.qty > 0 ? item.qty : 1,
    unit: 'job',
    standardPrice: null,
    changedFromStandard: false,
    partsMaterials: false,
    checklist: [],
  }))
  if (details.discountCents > 0) {
    lines.push({ id: uid('line'), catalogId: null, name: 'Discount', description: '', price: -round2(details.discountCents / 100), quantity: 1, unit: 'job', standardPrice: null, changedFromStandard: false, partsMaterials: false, checklist: [] })
  }
  if (details.taxCents > 0) {
    lines.push({ id: uid('line'), catalogId: null, name: 'Tax', description: '', price: round2(details.taxCents / 100), quantity: 1, unit: 'job', standardPrice: null, changedFromStandard: false, partsMaterials: false, checklist: [] })
  }
  const linesTotal = round2(lines.reduce((sum, line) => sum + line.price * (line.quantity || 1), 0))
  const total = round2(details.totalCents / 100)
  if (lines.length === 0 || Math.abs(linesTotal - total) > 0.009) {
    lines.length = 0
    lines.push({ id: uid('line'), catalogId: null, name: `Estimate ${input.number}`.trim(), description: '', price: total, quantity: 1, unit: 'job', standardPrice: null, changedFromStandard: false, partsMaterials: false, checklist: [] })
  }
  const image = input.signatureDataUrl.startsWith('data:image/') && input.signatureDataUrl.length <= 500_000 ? input.signatureDataUrl : ''
  const job: Job = {
    id: jobId,
    customerId: customer.id,
    techId: null,
    date: '',
    start: '',
    end: '',
    status: 'scheduled',
    source: 'direct',
    doNotMessage: input.misterBrush,
    payOnly: true,
    keepOffMisterBrush: true,
    payOnlyMisterBrush: input.misterBrush,
    lines,
    customerNotes: '',
    officeNotes: `Pay-only record for estimate ${input.number} signed on the estimates site. Not a scheduled job.`,
    createdAt: now,
    paySignName: input.signerName || 'Signed',
    paySignDataUrl: image,
    paySignedAt: input.signedAt,
    paySignIp: details.signerIp || '',
    signedTotal: total,
    originalLines: [],
    recordedByName: '',
    recordedByUserId: null,
    updatedAt: now,
    payTerms: null,
    onMyWaySentAt: null,
    onMyWayTexted: false,
    arrivedAt: null,
    estimateSignToken: input.token,
    estimateSignUrl: '',
    estimateRemoteId: input.remoteId,
    estimateRemoteNumber: input.number,
    estimateRemoteStatus: 'approved',
    remoteSignedAt: input.signedAt,
  }
  data.jobs.push(job)
  data.activity.push({ id: uid('act'), jobId, text: `${customer.name} signed estimate ${input.number} on the estimates site (no worker-app job). Pay link record created.`, createdAt: now })
  return job
}

export class Store {
  private data: StoreData
  private queue: Promise<unknown> = Promise.resolve()
  private importing = false
  private allowedUsersReady = false
  private allowedUsersNote = ''
  private revokedSessions = new Set<string>()
  private backend: 'file' | 'postgres' | 'memory'
  private db: Db | null
  private documentVersion = 0
  private pullInFlight: Promise<unknown> | null = null
  private lastPullAt = 0
  private pullBackoffUntil = 0
  private pullRetryTimer: ReturnType<typeof setTimeout> | null = null
  private backgroundTasks = new Set<Promise<unknown>>()
  private pilotSyncWanted = false
  private pilotSyncRunning = false
  private crmFlushTimer: ReturnType<typeof setTimeout> | null = null
  private crmFlushRunning: Promise<void> | null = null
  private crmFlushAgain = false

  constructor(private file: string, options?: { data?: StoreData; backend?: 'file' | 'postgres' | 'memory'; db?: Db | null }) {
    this.backend = options?.backend ?? (pilotMemory() ? 'memory' : 'file')
    this.db = options?.db ?? null
    if (options?.data) {
      this.data = options.data
      ensureCollections(this.data)
    } else if (this.backend === 'postgres' || this.backend === 'memory') {
      this.data = freshStore()
    } else {
      this.data = this.load()
    }
  }

  static async open(file: string): Promise<Store> {
    const runningTests = Boolean(process.env.NODE_TEST_CONTEXT) || process.argv.includes('--test') || process.execArgv.includes('--test')
    const url = runningTests && process.env.DATABASE_URL !== process.env.GOLIVE_TEST_DATABASE_URL
      ? undefined
      : process.env.DATABASE_URL
    bootLog('open', { status: 'started', sampleData: sampleDataOn(), highlevel: highlevelImportOn(), postgres: Boolean(url) })
    if (!url && pilotMemory()) {
      const store = new Store(file, { backend: 'memory' })
      bootLog('storage', { status: 'ok', backend: 'memory', jobs: store.data.jobs.length })
      await store.finishBoot()
      return store
    }
    if (!url) {
      const store = new Store(file)
      bootLog('storage', { status: 'ok', backend: 'file', jobs: store.data.jobs.length })
      await store.finishBoot()
      return store
    }
    bootLog('database', { status: 'started' })
    const db = await openDatabase(url)
    try {
      bootLog('migrations', { status: 'started' })
      const record = await readAppRecord(db)
      const loaded = record?.document ?? null
      bootLog('migrations', { status: 'ok', version: record?.version ?? 0, jobs: loaded?.jobs.length ?? 0 })
      if (!loaded) {
        const store = new Store(file, { backend: 'postgres', db })
        await store.persist(store.data)
        bootLog('storage', { status: 'ok', backend: 'postgres', jobs: store.data.jobs.length, created: true })
        await store.finishBoot()
        return store
      }
      if (!sampleDataOn() && storeLooksLikeSample(loaded)) {
        const live = freshStore()
        live.users = loaded.users ?? []
        live.sessions = loaded.sessions ?? []
        const store = new Store(file, { data: live, backend: 'postgres', db })
        await store.persist(store.data)
        bootLog('storage', { status: 'ok', backend: 'postgres', jobs: store.data.jobs.length, replacedSample: true })
        await store.finishBoot()
        return store
      }
      const settledBefore = loaded.jobs.filter((job) => settledOutsideApp(job, loaded) && job.payTerms).length
      const added = ensureCollections(loaded)
      const zelleChanged = loaded.settings ? normalizeZelleSettings(loaded.settings) : false
      const shifted = shiftSampleDates(loaded)
      bootLog('collections', {
        status: 'ok',
        changed: added || zelleChanged || shifted,
        payTermsCleared: settledBefore,
        sampleShift: shifted,
      })
      const store = new Store(file, { data: loaded, backend: 'postgres', db })
      store.documentVersion = record?.version ?? 0
      if (added || zelleChanged || shifted) await store.persistBootMigrations()
      bootLog('storage', { status: 'ok', backend: 'postgres', jobs: store.data.jobs.length, version: store.documentVersion })
      await store.finishBoot()
      return store
    } catch (error) {
      bootLog('database', { status: 'error', message: bootErrorMessage(error) })
      await db.end().catch(() => undefined)
      throw sanitizeDbError(error)
    }
  }

  /** Boot steps that run after the document is loaded and migrations have finished. */
  private async finishBoot() {
    await this.bootStep('backfill-job-numbers', () => this.backfillJobNumbers())
    await this.bootStep('backfill-paid-jobs', () => this.backfillPaidJobs())
    await this.bootStep('backfill-imported-completions', () => this.backfillImportedCompletions())
    await this.bootStep('rename-owner-tech', () => this.renameOwnerTechIfNeeded())
    await this.bootStep('demo-tech-users', () => this.seedDemoTechUsers())
    await this.bootStep('settle-imported-history', async () => {
      const waiting = this.data.jobs.filter((job) => settledOutsideApp(job, this.data) && job.payTerms).length
      if (!waiting) return { changed: false, cleared: 0 }
      return this.update((data) => {
        let cleared = 0
        for (const job of data.jobs) {
          if (!settledOutsideApp(job, data) || !job.payTerms) continue
          job.payTerms = null
          cleared += 1
        }
        return { changed: cleared > 0, cleared }
      })
    })
    bootLog('correct-imported-dates', { status: 'started', afterMigrations: this.backend === 'postgres' })
    try {
      const dates = await this.correctImportedJobDates()
      bootLog('correct-imported-dates', { status: 'error' in dates && dates.error ? 'error' : 'ok', ...dates })
    } catch (error) {
      bootLog('correct-imported-dates', { status: 'error', statusCode: bootErrorStatus(error), message: bootErrorMessage(error) })
    }
    void this.backfillCustomerLocations()
    bootLog('open', { status: 'ok', jobs: this.data.jobs.length })
  }

  private async bootStep(step: string, run: () => Promise<Record<string, unknown>>) {
    bootLog(step, { status: 'started' })
    try {
      const result = await run()
      bootLog(step, { status: 'ok', ...result })
    } catch (error) {
      bootLog(step, { status: 'error', message: bootErrorMessage(error) })
      throw error
    }
  }

  private load(): StoreData {
    if (!existsSync(this.file)) {
      const seeded = freshStore()
      this.writeFile(seeded)
      return seeded
    }
    const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as StoreData
    if (!sampleDataOn() && storeLooksLikeSample(parsed)) {
      const live = freshStore()
      live.users = parsed.users ?? []
      live.sessions = parsed.sessions ?? []
      this.writeFile(live)
      return live
    }
    const added = ensureCollections(parsed)
    const zelleChanged = parsed.settings ? normalizeZelleSettings(parsed.settings) : false
    const shifted = shiftSampleDates(parsed)
    if (added || zelleChanged || shifted) this.writeFile(parsed)
    return parsed
  }

  private writeFile(data: StoreData) {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(data))
    renameSync(tmp, this.file)
  }


  private trackBackground(task: Promise<unknown>) {
    this.backgroundTasks.add(task)
    void task.finally(() => this.backgroundTasks.delete(task))
  }

  /** Wait until background sends and CRM notes finish. Used by tests and shutdown. */
  private tapReceiptQueue: string[] = []

  private sendQueuedTapReceipts<T>(saved: T): T {
    const ids = this.tapReceiptQueue.splice(0)
    for (const id of ids) this.trackBackground(this.afterCardPayment(id))
    return saved
  }

  async flushBackground(): Promise<void> {
    for (let i = 0; i < 50; i++) {
      if (this.crmFlushTimer) {
        clearTimeout(this.crmFlushTimer)
        this.crmFlushTimer = null
        this.startCrmFlush()
      }
      const pending = [...this.backgroundTasks]
      if (this.crmFlushRunning) pending.push(this.crmFlushRunning)
      if (pending.length === 0) {
        const more = await this.read((data) => (data.crmOutbox ?? []).some((event) => event.pendingDelivery))
        if (!more) return
        this.startCrmFlush()
        continue
      }
      await Promise.allSettled(pending)
    }
  }

  private scheduleCrmFlush() {
    if (this.crmFlushTimer) return
    this.crmFlushTimer = setTimeout(() => {
      this.crmFlushTimer = null
      this.startCrmFlush()
    }, 20)
    this.crmFlushTimer.unref?.()
  }

  private startCrmFlush() {
    if (this.crmFlushRunning) {
      this.crmFlushAgain = true
      return
    }
    const run = this.flushCrmOutbox()
      .catch((error) => {
        bootLog('crm-background', { status: 'error', message: bootErrorMessage(error) })
      })
      .finally(() => {
        this.crmFlushRunning = null
        if (this.crmFlushAgain) {
          this.crmFlushAgain = false
          this.scheduleCrmFlush()
        }
      })
    this.crmFlushRunning = run
    this.trackBackground(run)
  }

  /** Deliver CRM notes that were queued during a save. Network calls run outside the lock. */
  private async flushCrmOutbox() {
    const pending = await this.read((data) => (data.crmOutbox ?? []).filter((event) => event.pendingDelivery).map((event) => ({
      id: event.id,
      payload: payloadFor(data, event, event.customerId ?? null),
      attempts: event.deliveryAttempts ?? 0,
    })))
    if (pending.length === 0) return
    const results = new Map<string, { ok: boolean; reason: 'not_configured' | 'not_sent' | 'sent' }>()
    for (const item of pending) {
      let delivery: { ok: boolean; reason: 'not_configured' | 'not_sent' | 'sent' } = { ok: false, reason: 'not_sent' }
      try {
        delivery = await highlevel.record(item.payload)
      } catch {
        delivery = { ok: false, reason: 'not_sent' }
      }
      results.set(item.id, { ok: delivery.ok, reason: delivery.ok ? 'sent' : delivery.reason })
    }
    let retry = false
    await this.update((data) => {
      for (const event of data.crmOutbox ?? []) {
        const result = results.get(event.id)
        if (!result || !event.pendingDelivery) continue
        if (result.ok) {
          event.status = 'sent'
          event.reason = 'sent'
          event.pendingDelivery = false
        } else if (result.reason === 'not_configured') {
          event.reason = 'not_configured'
          event.pendingDelivery = false
        } else {
          event.deliveryAttempts = (event.deliveryAttempts ?? 0) + 1
          if (event.deliveryAttempts >= 5) {
            event.pendingDelivery = false
            event.reason = 'not_sent'
            data.activity.push({
              id: uid('act'),
              jobId: event.jobId,
              text: `Office: a CRM note could not be sent to HighLevel after ${event.deliveryAttempts} tries: ${event.summary}`,
              createdAt: new Date().toISOString(),
            })
          } else {
            retry = true
          }
        }
        if (!event.pendingDelivery) {
          const outcome = event.status === 'sent' ? 'Sent to HighLevel.' : 'Not sent.'
          data.activity.push({
            id: uid('act'),
            jobId: event.jobId,
            text: `CRM note: ${event.summary} ${outcome}`,
            createdAt: new Date().toISOString(),
          })
        }
      }
    })
    if (retry) {
      setTimeout(() => this.scheduleCrmFlush(), 30_000).unref?.()
    }
  }

  /** File-backed stores used to sync every job to HighLevel inside each save. Now it runs after the save returns. */
  private async runPilotSyncInBackground() {
    if (this.pilotSyncRunning) {
      this.pilotSyncWanted = true
      return
    }
    this.pilotSyncRunning = true
    this.importing = true
    try {
      const scratch = structuredClone(this.data)
      const linksBefore = new Set((scratch.crmLinks ?? []).map((link) => `${link.kind}:${link.localId}:${link.remoteId}`))
      const syncBefore = scratch.syncPlan.length
      await syncPilotCrm(scratch, process.env, globalThis.fetch)
      const newLinks = (scratch.crmLinks ?? []).filter((link) => !linksBefore.has(`${link.kind}:${link.localId}:${link.remoteId}`))
      const newSync = scratch.syncPlan.slice(syncBefore)
      if (newLinks.length || newSync.length) {
        await this.update((data) => {
          if (!Array.isArray(data.crmLinks)) data.crmLinks = []
          for (const link of newLinks) {
            if (!data.crmLinks.some((entry) => entry.kind === link.kind && entry.localId === link.localId)) data.crmLinks.push(link)
          }
          data.syncPlan.push(...newSync)
        })
      }
    } catch (error) {
      bootLog('pilot-crm-sync', { status: 'error', message: bootErrorMessage(error) })
    } finally {
      this.importing = false
      this.pilotSyncRunning = false
    }
  }

  /** After a restart, finish On my way sends that were still pending. */
  async resumePendingOnMyWay() {
    const ids = await this.read((data) => data.jobs.filter((job) => job.onMyWayPending).map((job) => job.id))
    for (const id of ids) {
      this.trackBackground(this.deliverOnMyWay(id).catch((error) => {
        bootLog('on-my-way-send', { jobId: id, status: 'error', message: bootErrorMessage(error) })
      }))
    }
    this.scheduleCrmFlush()
    return ids.length
  }

  async close() {
    if (this.pullRetryTimer) clearTimeout(this.pullRetryTimer)
    this.pullRetryTimer = null
    if (this.db) await this.db.end()
    this.db = null
  }

  /** Save a boot migration. A stale copy is re-read and the defaults are applied again. */
  private async persistBootMigrations() {
    let write = true
    await retryOnStaleCopy(
      async () => {
        if (!write) return
        await this.persist(this.data)
      },
      async () => {
        bootLog('boot-persist-retry', { status: 'retry', version: this.documentVersion })
        if (!this.db) throw new Error('Could not use the database. The connection is missing.')
        const record = await readAppRecord(this.db)
        if (!record) throw new Error('The saved copy is missing.')
        this.data = record.document
        this.documentVersion = record.version
        const added = ensureCollections(this.data)
        const zelleChanged = this.data.settings ? normalizeZelleSettings(this.data.settings) : false
        const shifted = shiftSampleDates(this.data)
        write = added || zelleChanged || shifted
      },
    )
  }

  private async persist(data: StoreData) {
    if (this.backend === 'memory') return
    if (this.backend === 'postgres') {
      if (!this.db) throw new Error('Could not use the database. The connection is missing.')
      if (this.documentVersion > 0) {
        this.documentVersion = await writeAppDocumentIfVersion(this.db, data, this.documentVersion)
        return
      }
      await writeAppDocument(this.db, data)
      const saved = await readAppRecord(this.db)
      this.documentVersion = saved?.version ?? 1
      return
    }
    this.writeFile(data)
  }

  private async update<T>(fn: (data: StoreData) => T | Promise<T>): Promise<T> {
    const task = this.queue.then(async () => {
      if (this.backend === 'postgres') {
        if (!this.db) throw new Error('Could not use the database. The connection is missing.')
        // Hand over a copy of the in-memory document. When the stored version still matches,
        // the lock reads only the version instead of downloading the whole document (photos included).
        const cached = this.documentVersion > 0 ? { document: structuredClone(this.data), version: this.documentVersion } : null
        const result = await withLockedDocument(this.db, async (loaded) => {
          const data = loaded ?? this.data
          ensureCollections(data)
          shiftSampleDates(data)
          const mbBefore = snapshotForMbSync(data)
          const linksBefore = snapshotEstimateLinks(data)
          const signedBefore = signedJobIdsForAutoPay(data)
          const result = await runWithDeferredCrm(async () => fn(data))
          queueAutoPayLinksForNewlySigned(data, signedBefore)
          clearChangedEstimateLinks(data, linksBefore)
          if (collectMbSyncEvents(mbBefore, data)) this.mbSyncWanted = true
          this.data = data
          return { data, result }
        }, cached)
        const version = await readAppVersion(this.db)
        if (version !== null) this.documentVersion = version
        return result
      }
      shiftSampleDates(this.data)
      const mbBefore = snapshotForMbSync(this.data)
      const linksBefore = snapshotEstimateLinks(this.data)
      const signedBefore = signedJobIdsForAutoPay(this.data)
      const result = await runWithDeferredCrm(async () => fn(this.data))
      queueAutoPayLinksForNewlySigned(this.data, signedBefore)
      clearChangedEstimateLinks(this.data, linksBefore)
      if (collectMbSyncEvents(mbBefore, this.data)) this.mbSyncWanted = true
      if (!this.importing && !sampleDataOn() && highlevelSendOn()) {
        this.pilotSyncWanted = true
      }
      await this.persist(this.data)
      return result
    })
    this.queue = task.then(
      () => undefined,
      () => undefined,
    )
    const result = await task
    this.scheduleCrmFlush()
    if (this.pilotSyncWanted) {
      this.pilotSyncWanted = false
      this.trackBackground(this.runPilotSyncInBackground())
    }
    if (this.mbSyncWanted) {
      this.mbSyncWanted = false
      this.kickMbSync()
    }
    if (autoPayLinkSendingOn() && Object.values(this.data.autoPayLink?.records ?? {}).some((record) => record.status === 'claimed' && !record.finishedAt)) {
      this.trackBackground(this.processAutoPayLinks().catch((error: unknown) => {
        console.error(`Auto pay link processing failed: ${error instanceof Error ? error.message : 'unknown error'}`)
      }))
    }
    if (this.customerStatusCrmWanted) {
      this.customerStatusCrmWanted = false
      this.kickCustomerStatusCrm()
    }
    this.scheduleMbPhotoFlush()
    return result
  }

  private customerStatusCrmWanted = false
  private customerStatusCrmRunning: Promise<void> | null = null

  /** Send queued customer status updates to HighLevel in the background. Never blocks the person saving. */
  private kickCustomerStatusCrm() {
    if (this.customerStatusCrmRunning) return
    const run = deliverCustomerStatusCrm({
      update: (fn) => this.update(fn),
      read: (fn) => this.read(fn),
    }).catch(() => undefined).finally(() => {
      this.customerStatusCrmRunning = null
    })
    this.customerStatusCrmRunning = run
    this.trackBackground(run)
  }

  private mbSyncWanted = false
  private mbSyncRunning: Promise<void> | null = null
  private mbSyncAgain = false
  private mbPhotoTimer: ReturnType<typeof setTimeout> | null = null

  /** Send queued Mister Brush events in the background. Never throws into a technician's action. */
  private kickMbSync() {
    if (!mbSyncOn()) return
    if (this.mbSyncRunning) {
      this.mbSyncAgain = true
      return
    }
    const run = deliverMbSync({
      update: (fn) => this.update(fn),
      read: (fn) => this.read(fn),
    }).catch(() => undefined).finally(() => {
      this.mbSyncRunning = null
      if (this.mbSyncAgain) {
        this.mbSyncAgain = false
        this.kickMbSync()
      }
    })
    this.mbSyncRunning = run
    this.trackBackground(run)
  }

  private scheduleMbPhotoFlush() {
    if (!mbSyncOn() || this.mbPhotoTimer) return
    const due = nextPhotoBatchDue(this.data)
    if (due === null) return
    const wait = Math.max(250, due - Date.now() + 50)
    this.mbPhotoTimer = setTimeout(() => {
      this.mbPhotoTimer = null
      this.update((data) => {
        releaseDuePhotoBatches(data)
      }).then(() => {
        this.kickMbSync()
        this.scheduleMbPhotoFlush()
      }).catch(() => undefined)
    }, wait)
    this.mbPhotoTimer.unref?.()
  }

  /** After a restart, deliver anything still queued and restart the photo batch timer. */
  resumeMbSync() {
    if (!mbSyncOn()) return
    this.kickMbSync()
    this.scheduleMbPhotoFlush()
  }

  mbSyncLog() {
    if (currentViewer()?.role !== 'owner') throw new AccessError(403, 'Only the owner can open that.')
    return this.read((data) => mbSyncLogForOwner(data))
  }

  /** A Mister Brush job photo, only with a valid short-lived sync link. */
  mbSyncPhoto(photoId: string, exp: unknown, sig: unknown) {
    if (!verifyMbLink('photo', photoId, exp, sig)) return null
    return this.read((data) => {
      const photo = data.photos.find((entry) => entry.id === photoId)
      const job = photo ? data.jobs.find((entry) => entry.id === photo.jobId) : undefined
      return photo && isMisterBrushJob(job) ? { dataUrl: photo.dataUrl } : null
    })
  }

  /** The invoice PDF for a Mister Brush job, only with a valid short-lived sync link. */
  async mbSyncInvoicePdf(jobId: string, exp: unknown, sig: unknown): Promise<Buffer | null> {
    if (!verifyMbLink('invoice', jobId, exp, sig)) return null
    const snapshot = await this.read((data) => {
      const job = data.jobs.find((entry) => entry.id === jobId)
      return job && isMisterBrushJob(job) ? structuredClone(data) : null
    })
    if (!snapshot) return null
    const job = snapshot.jobs.find((entry) => entry.id === jobId)!
    const built = await buildJobDocument(snapshot, job, 'invoice', undefined, undefined, { localOnly: true })
    return built.pdf
  }

  private async read<T>(fn: (data: StoreData) => T): Promise<T> {
    const task = this.queue.then(async () => {
      if (this.backend === 'postgres' && this.db) {
        const remoteVersion = await readAppVersion(this.db)
        if (remoteVersion === null || remoteVersion !== this.documentVersion) {
          const loaded = await readAppRecord(this.db)
          if (loaded) {
            ensureCollections(loaded.document)
            this.data = loaded.document
            this.documentVersion = loaded.version
          }
        }
      }
      if (shiftSampleDates(this.data)) await this.persist(this.data)
      return fn(this.data)
    })
    this.queue = task.then(
      () => undefined,
      () => undefined,
    )
    return task
  }

  /** Separate, small storage for today's technician locations; never rewrites the live document. */
  locationHost(): LocationHost {
    return {
      backend: this.backend,
      file: this.file,
      snapshot: (fn) => this.read(fn),
      database: (fn) => {
        const task = this.queue.then(async () => {
          if (!this.db) throw new Error('Could not use the database. The connection is missing.')
          return fn(this.db as Db)
        })
        this.queue = task.then(() => undefined, () => undefined)
        return task
      },
    }
  }

  /** One photo, only if this viewer can see its job. */
  photoForViewer(photoId: string) {
    return this.read((data) => {
      const viewer = currentViewer()
      const source = viewer ? scopeStore(data, viewer) : stripMbSync(data)
      const photo = source.photos.find((entry) => entry.id === photoId)
      return photo ? { dataUrl: photo.dataUrl } : null
    })
  }

  async bootstrap(demoRole?: string | null) {
    await this.ensureAllowedUsers()
    await this.renameOwnerTechIfNeeded()
    await this.backfillJobNumbers()
    await this.backfillPaidJobs()
    await this.backfillImportedCompletions()
    void this.backfillCustomerLocations()
    return this.read((data) => {
      const viewer = currentViewer()
      const source = viewer ? scopeStore(data, viewer) : stripMbSync(data)
      const technician = viewer?.role === 'technician' || (!viewer && demoRole === 'technician')
      const techIds = technician ? (viewer?.techId ? [viewer.techId] : []) : source.techs.map((tech) => tech.id)
      const techPay = technician
        ? techIds.flatMap((techId) => {
          const statement = techStatement(source, techId)
          if (!statement) return []
          const week = settlementWeek(nyDateISO(), source.settings.payoutWeekday)
          const weekStatement = techStatement(source, techId, week)
          return [{
            techId,
            earned: statement.earned,
            tips: statement.tips,
            tipPay: statement.tipPay,
            paidOut: statement.paidOut,
            balance: statement.balance,
            cashHeld: statement.cashHeld,
            cashTips: statement.cashTips,
            cardTips: statement.cardTips,
            handedIn: statement.handedIn,
            cashCollected: statement.cashCollected,
            net: statement.net,
            weekStart: week.start,
            weekEnd: week.end,
            payoutDate: week.payoutDate,
            payoutWeekday: week.payoutWeekday,
            weekEarned: weekStatement?.earned ?? 0,
            weekCardTips: weekStatement?.cardTips ?? 0,
            weekCashTips: weekStatement?.cashTips ?? 0,
            weekCashHeld: weekStatement?.cashHeld ?? 0,
            weekHandedIn: weekStatement?.handedIn ?? 0,
            weekNet: weekStatement?.net ?? 0,
            lines: (weekStatement?.lines ?? statement.lines).map((line) => {
              const hideBreakdown = line.source === 'mister_brush' || line.partner > 0
              return {
                ...line,
                techId,
                source: 'direct' as const,
                partner: 0,
                ...(hideBreakdown
                  ? {
                    amount: 0,
                    jobTotal: 0,
                    commissionBase: 0,
                    rate: 0,
                    hideBreakdown: true,
                    calculation: `Commission ${line.commission.toFixed(2)}.`,
                  }
                  : {}),
              }
            }),
          }]
        })
        : undefined
      const dispatcher = viewer?.role === 'dispatcher' || (!viewer && demoRole === 'dispatcher')
      const scoped = clone(withoutSecrets(source))
      // Send photo links instead of the full image data. The images were about 2.3 MB of every reload,
      // and copying and sending them made each screen refresh slow.
      scoped.photos = scoped.photos.map((photo) => ({ ...photo, dataUrl: `/api/photos/${encodeURIComponent(photo.id)}` }))
      if (!viewer || viewer.role === 'office') scoped.techs = scoped.techs.map(stripHome)
      if (viewer?.role === 'technician' || viewer?.role === 'dispatcher' || (!viewer && (demoRole === 'technician' || demoRole === 'dispatcher'))) {
        scoped.jobs = scoped.jobs.filter((job) => job.status !== 'cancelled')
      }
      // Pay-only records (signed estimates with no worker-app job) are not tech jobs or route stops.
      scoped.jobs = scoped.jobs.filter((job) => !job.payOnly)
      const linkedCustomers = new Set((data.crmLinks ?? []).filter((link) => link.kind === 'contact').map((link) => link.localId))
      scoped.jobs = scoped.jobs.map((job) => ({ ...job, customerLinked: linkedCustomers.has(job.customerId) }))
      return {
        ...scoped,
        today: nyDateISO(),
        now: new Date().toISOString(),
        demoIdentities: sampleDataOn() && authPlan().mode === 'demo'
          ? data.techs.filter((tech) => tech.active).map((tech) => ({ id: tech.id, name: tech.name, color: tech.color }))
          : undefined,
        surchargePlan: dispatcher
          ? { enabled: false, wallets: false, disclosureApproved: false, disclosureVisible: false, onlinePercent: 0, onlineFixed: 0, tapPercent: 0, tapFixed: 0, tapAppPercent: 0, capPercent: 0 }
          : surchargePlan(),
        sampleData: sampleDataOn(),
        customerTexts: !sampleDataOn() && highlevelSendOn(),
        liveCharges: stripePlan().liveCharges,
        tapApp: tapAppFromEnv() === 'stripe_terminal' && data.settings.tapToPayProvider !== 'stripe_terminal' && !process.env.TAP_APP
          ? data.settings.tapToPayProvider
          : tapAppFromEnv(),
        stripeTerminalIosUrl: terminalIosUrl(process.env.STRIPE_TERMINAL_IOS_URL),
        ...(techPay ? { techPay } : {}),
      }
    })
  }

  reset() {
    officeOnly()
    return this.update((data) => {
      const users = data.users ?? []
      const sessions = data.sessions ?? []
      const seeded = freshStore()
      for (const key of Object.keys(data)) delete (data as Record<string, unknown>)[key]
      Object.assign(data, seeded, { users, sessions })
      this.data = data
      return { ok: true as const }
    })
  }

  async searchCustomers(query: string, page: { offset?: number; limit?: number } = {}) {
    dispatchOnly()
    const raw = query.trim().slice(0, 80)
    const needle = raw.toLowerCase()
    const digits = raw.replace(/\D/g, '')
    const limit = Math.min(100, Math.max(1, Number.isFinite(page.limit) ? Number(page.limit) : 50))
    const offset = Math.max(0, Number.isFinite(page.offset) ? Number(page.offset) : 0)
    return this.read((data) => {
      const matched = []
      for (const customer of data.customers) {
        const jobs = data.jobs.filter((job) => job.customerId === customer.id)
        if (needle) {
          const hay = [
            customer.name,
            customer.phone,
            customer.email,
            customer.line1,
            customer.city,
            customer.state,
            customer.zip,
            customer.neighborhood,
            ...jobs.flatMap((job) => [job.id, jobCode(job), tapReference(job.id), job.estimateRemoteNumber]),
          ].join(' ').toLowerCase()
          const phoneDigits = customer.phone.replace(/\D/g, '')
          const hit = hay.includes(needle) || (digits.length >= 3 && phoneDigits.includes(digits))
          if (!hit) continue
        }
        const openJobs = jobs
          .slice()
          .sort((a, b) => b.date.localeCompare(a.date) || b.start.localeCompare(a.start))
          .map((job) => {
            const tech = data.techs.find((entry) => entry.id === job.techId)
            return {
              id: job.id,
              date: job.date,
              start: job.start,
              status: job.status,
              code: jobCode(job),
              techId: job.techId,
              techName: tech?.name ?? 'Unassigned',
              misterBrush: job.source === 'mister_brush',
            }
          })
        matched.push({
          id: customer.id,
          name: customer.name,
          phone: customer.phone,
          email: customer.email,
          address: formatAddress(customer),
          jobs: openJobs,
        })
      }
      matched.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id))
      return {
        results: matched.slice(offset, offset + limit),
        count: matched.length,
        offset,
        limit,
      }
    })
  }

  async assignHints(jobId: string) {
    dispatchOnly()
    const snapshot = await this.read((data) => {
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      const customer = must(data.customers.find((entry) => entry.id === job.customerId), 'Customer not found.')
      const known = !needsGeocode(customer.lat, customer.lng)
      return { techs: data.techs.filter((tech) => tech.active), point: known ? { lat: customer.lat, lng: customer.lng } : { lat: Number.NaN, lng: Number.NaN } }
    })
    return { techs: await driveHints(snapshot.techs, snapshot.point) }
  }

  async createCustomer(input: Partial<Customer>) {
    dispatchOnly()
    const name = text(input.name, 80)
    if (!name) throw new HttpError(400, 'Customer name is required.')
    const email = text(input.email, 120)
    if (email.toLowerCase().includes('enterprisescrowder')) {
      throw new HttpError(400, 'That email cannot be stored.')
    }
    if (sampleDataOn() && email && !email.endsWith('@example.com')) {
      throw new HttpError(400, 'Use a sample email ending in @example.com. This demo does not store real customer emails.')
    }
    const created = await this.update((data) => {
      const customer: Customer = {
        id: uid('cust'),
        name,
        phone: text(input.phone, 30) || '(404) 555-0100',
        email,
        line1: text(input.line1, 120) || 'Sample address',
        city: text(input.city, 60) || 'Atlanta',
        state: 'GA',
        zip: text(input.zip, 10) || '30303',
        neighborhood: text(input.neighborhood, 60) || 'Atlanta',
        lat: Number.isFinite(Number(input.lat)) ? Number(input.lat) : 33.755,
        lng: Number.isFinite(Number(input.lng)) ? Number(input.lng) : -84.39,
        notes: sampleDataOn() ? 'Sample customer. Not a real account.' : '',
      }
      data.customers.push(customer)
      return clone(customer)
    })
    await this.geocodeCustomer(created.id, { quiet: true, force: true })
    return this.read((data) => clone(must(data.customers.find((entry) => entry.id === created.id), 'Customer not found.')))
  }

  async updateCustomer(id: string, input: Record<string, unknown>) {
    dispatchOnly()
    const saved = await this.update((data) => {
      const customer = data.customers.find((entry) => entry.id === id)
      if (!customer) throw new HttpError(404, 'Customer not found.')
      const before = formatAddress(customer)
      if (input.name !== undefined) {
        const name = text(input.name, 80)
        if (!name) throw new HttpError(400, 'Customer name is required.')
        customer.name = name
      }
      if (input.phone !== undefined) customer.phone = text(input.phone, 30)
      if (input.email !== undefined) {
        const email = text(input.email, 120)
        if (email.toLowerCase().includes('enterprisescrowder')) throw new HttpError(400, 'That email cannot be stored.')
        customer.email = email
      }
      if (input.line1 !== undefined) customer.line1 = text(input.line1, 120)
      if (input.city !== undefined) customer.city = text(input.city, 60) || customer.city
      if (input.zip !== undefined) customer.zip = text(input.zip, 10) || customer.zip
      if (input.notes !== undefined) customer.notes = text(input.notes, 1000)
      if (formatAddress(customer) !== before) {
        customer.geocodedAddress = undefined
        customer.geocodeApproximate = false
      }
      return { customer: clone(customer), moved: formatAddress(customer) !== before }
    })
    if (saved.moved) await this.geocodeCustomer(id, { quiet: true, force: true })
    return this.read((data) => clone(data.customers.find((entry) => entry.id === id) ?? saved.customer))
  }

  async geocodeCustomer(id: string, options: { quiet?: boolean; force?: boolean } = {}) {
    const snapshot = await this.read((data) => {
      const customer = data.customers.find((entry) => entry.id === id)
      if (!customer) return null
      const viewer = currentViewer()
      if (viewer?.role === 'technician') {
        const allowed = data.jobs.some((job) => job.customerId === id && job.techId === viewer.techId)
        if (!allowed) return null
      }
      return { address: formatAddress(customer), city: customer.city, state: customer.state, lat: customer.lat, lng: customer.lng, geocodedAddress: customer.geocodedAddress, geocodeApproximate: customer.geocodeApproximate === true }
    })
    if (!snapshot) {
      if (options.quiet) return null
      throw new HttpError(404, 'Customer not found.')
    }
    if (!options.force && !customerNeedsGeocode(snapshot, snapshot.address) && validCoords(snapshot.lat, snapshot.lng)) {
      return { lat: snapshot.lat, lng: snapshot.lng, approximate: snapshot.geocodeApproximate }
    }
    if (!customerGeocodeOn()) return null
    try {
      const point = await lookupCustomerGeocode({ address: snapshot.address, city: snapshot.city, state: snapshot.state })
      if (needsGeocode(point.lat, point.lng)) throw new HttpError(404, 'Address was not found.')
      await this.update((data) => {
        const customer = data.customers.find((entry) => entry.id === id)
        if (!customer) return
        customer.lat = point.lat
        customer.lng = point.lng
        customer.geocodedAddress = snapshot.address
        customer.geocodeApproximate = point.approximate
      })
      return { lat: point.lat, lng: point.lng, approximate: point.approximate }
    } catch (error) {
      if (options.quiet) return null
      throw error
    }
  }

  async backfillCustomerLocations() {
    if (!customerGeocodeOn()) return { updated: 0 }
    const ids = await this.read((data) => data.customers.filter((customer) => customerNeedsGeocode(customer, formatAddress(customer))).map((customer) => customer.id))
    let updated = 0
    for (const id of ids) {
      const point = await this.geocodeCustomer(id, { quiet: true })
      if (point) updated += 1
    }
    return { updated }
  }

  async saveCatalog(input: Partial<CatalogItem> & { id?: string }) {
    officeOnly()
    const name = text(input.name, 80)
    if (!name) throw new HttpError(400, 'Service name is required.')
    const price = amountOf(input.price ?? 0, 'Price')
    const checklist = Array.isArray(input.checklist)
      ? input.checklist.map((line) => text(line, 80)).filter(Boolean).slice(0, 12)
      : ['Walk the job', 'Before and after photos', 'Customer walkthrough']
    officeOnly()
    return this.update((data) => {
      if (input.id) {
        const item = must(data.catalog.find((entry) => entry.id === input.id), 'Service not found.')
        item.name = name
        item.category = text(input.category, 40) || item.category
        item.description = text(input.description, 1000)
        const previous = item.price
        item.price = price
        item.checklist = checklist
        if (typeof input.active === 'boolean') item.active = input.active
        if (input.unit) item.unit = text(input.unit, 20) || item.unit
        if (input.sortOrder != null && Number.isFinite(Number(input.sortOrder))) item.sortOrder = Number(input.sortOrder)
        if (previous !== price) audit(data, 'price_change', `Catalog price for ${item.name} changed from $${previous.toFixed(2)} to $${price.toFixed(2)}.`)
        return clone(item)
      }
      const item: CatalogItem = {
        id: uid('cat'),
        name,
        category: text(input.category, 40) || 'General',
        description: text(input.description, 1000),
        price,
        checklist,
        active: true,
        unit: text(input.unit, 20) || 'job',
        sortOrder: Number.isFinite(Number(input.sortOrder)) ? Number(input.sortOrder) : data.catalog.length + 1,
        sample: input.sample !== false,
      }
      data.catalog.push(item)
      return clone(item)
    })
  }

  async saveTech(id: string, input: { commissionPercent?: number; name?: string }) {
    officeOnly()
    const wantsName = input.name !== undefined
    const wantsCommission = input.commissionPercent !== undefined
    if (!wantsName && !wantsCommission) throw new HttpError(400, 'Enter a display name or a commission.')
    const displayName = wantsName ? text(input.name, 80) : ''
    if (wantsName && !displayName) throw new HttpError(400, 'Enter the technician display name.')
    const percent = Number(input.commissionPercent)
    if (wantsCommission && (!Number.isFinite(percent) || percent < 0 || percent > 100)) {
      throw new HttpError(400, 'Commission needs to be between 0% and 100%.')
    }
    return this.update((data) => {
      const tech = must(data.techs.find((entry) => entry.id === id), 'Technician not found.')
      if (wantsName && tech.name !== displayName) {
        const previous = tech.name
        tech.name = displayName
        for (const entry of data.googleAllowlist ?? []) {
          if (entry.techId === tech.id && entry.role === 'technician') entry.name = displayName
        }
        audit(data, 'tech_name', `Display name for ${previous} changed to ${displayName}.`)
      }
      if (wantsCommission) {
        tech.commissionRate = round2(percent / 100)
        if (tech.payMode === 'flat') tech.payMode = 'percent'
        const viewer = currentViewer()
        data.payRuleLog.push({
          id: uid('payrule'),
          techId: tech.id,
          at: new Date().toISOString(),
          effectiveDate: nyDateISO(),
          actor: viewer?.name ?? 'Sample demo',
          actorUserId: viewer?.userId ?? null,
          detail: `Commission set to ${percent}% starting ${nyDateISO()}. Past completed jobs keep the earlier rate.`,
        })
        audit(data, 'pay_rule', `Pay rule for ${tech.name} changed. Effective ${nyDateISO()}.`)
      }
      return clone(tech)
    })
  }

  async saveSettings(input: Partial<Settings>) {
    const reviewUrl = input.reviewUrl == null ? undefined : text(input.reviewUrl, 200)
    if (reviewUrl && !/^https:\/\//.test(reviewUrl)) throw new HttpError(400, 'Review link needs to start with https://')
    let split: number | undefined
    if (input.misterBrushSplit != null) {
      split = Number(input.misterBrushSplit)
      if (!Number.isFinite(split) || split < 0 || split > 1) throw new HttpError(400, 'Split needs to be between 0 and 1.')
      split = round2(split)
    }
    officeOnly()
    return this.update((data) => {
      if (typeof input.collectOnSite === 'boolean') data.settings.collectOnSite = input.collectOnSite
      if (input.zelleName != null) data.settings.zelleName = text(input.zelleName, 80) || ZELLE.name
      if (input.zelleContact != null) {
        const contact = text(input.zelleContact, 80)
        if (contact.includes('@')) throw new HttpError(400, 'Use the Zelle tag, not an email.')
        data.settings.zelleContact = contact || ZELLE.tag
      }
      if (input.zelleMemo != null) data.settings.zelleMemo = text(input.zelleMemo, 240)
      normalizeZelleSettings(data.settings)
      if (reviewUrl !== undefined) data.settings.reviewUrl = reviewUrl
      if (split !== undefined) data.settings.misterBrushSplit = split
      if (input.payoutWeekday != null) data.settings.payoutWeekday = normalizePayoutWeekday(input.payoutWeekday)
      if (input.cardSurchargePercent != null) {
        throw new HttpError(400, 'The credit card surcharge is set from processing cost. Use SURCHARGE_ENABLED on the server.')
      }
      if (input.documentMessage != null) {
        const message = text(input.documentMessage, 400)
        if (message.toLowerCase().includes('enterprisescrowder')) throw new HttpError(400, 'That email cannot be stored.')
        data.settings.documentMessage = message || DEFAULT_DOCUMENT_MESSAGE
      }
      if (input.payOverTimeMinimum != null) {
        const minimum = Number(input.payOverTimeMinimum)
        if (!Number.isFinite(minimum) || minimum < 0) throw new HttpError(400, 'Pay-over-time amount needs to be zero or more.')
        data.settings.payOverTimeMinimum = round2(minimum)
      }
      if (input.tapToPayProvider != null) {
        if (input.tapToPayProvider !== 'payment_for_stripe' && input.tapToPayProvider !== 'stripe_dashboard' && input.tapToPayProvider !== 'stripe_terminal') {
          throw new HttpError(400, 'Pick Stripe Terminal, the Stripe Dashboard app, or Payment for Stripe.')
        }
        data.settings.tapToPayProvider = input.tapToPayProvider
      }
      return clone(data.settings)
    })
  }

  private jobFrom(data: StoreData, input: Record<string, unknown>, existing?: Job): Job {
    const customerId = text(input.customerId ?? existing?.customerId, 40)
    must(data.customers.find((c) => c.id === customerId), 'Pick a customer.')
    const customer = data.customers.find((c) => c.id === customerId)
    const suggested = !existing && input.techId === undefined ? techIdForZip(data.techs, customer?.zip ?? '') : null
    const techIdRaw = input.techId === undefined ? existing?.techId ?? suggested : input.techId
    const techId = techIdRaw ? text(techIdRaw, 40) : null
    if (techId) must(data.techs.find((t) => t.id === techId), 'Pick a technician.')
    const date = text(input.date ?? existing?.date, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'Pick a date.')
    const start = text(input.start ?? existing?.start, 5)
    const end = text(input.end ?? existing?.end, 5)
    if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) throw new HttpError(400, 'Pick a start and end time.')
    const status = text(input.status ?? existing?.status ?? 'scheduled', 20) as JobStatus
    if (!STATUSES.includes(status)) throw new HttpError(400, 'That status is not used.')
    const source = text(input.source ?? existing?.source ?? 'direct', 20) as JobSource
    if (!SOURCES.includes(source)) throw new HttpError(400, 'Job source needs to be Express Air or Mister Brush.')
    const catalogIds = Array.isArray(input.catalogIds) ? input.catalogIds.map((id) => String(id)) : null
    if (existing && signedJob(existing, data) && (catalogIds || Array.isArray(input.lines))) {
      throw new HttpError(400, 'After signing, change items with a change order.')
    }
    let lines = existing?.lines ?? []
    if (catalogIds) {
      if (catalogIds.length === 0) throw new HttpError(400, 'Pick at least one service.')
      lines = catalogIds.map((catalogId) => {
        const kept = existing?.lines.find((line) => line.catalogId === catalogId)
        if (kept) return kept
        const item = must(data.catalog.find((entry) => entry.id === catalogId), 'That service is not in the catalog.')
        const line: JobLine = {
          id: uid('line'),
          catalogId,
          name: item.name,
          description: item.description,
          price: item.price,
          quantity: 1,
          unit: item.unit || 'job',
          standardPrice: item.price,
          changedFromStandard: false,
          partsMaterials: isMaterialsCategory(item.category),
          checklist: checklistFrom(item.checklist),
        }
        return line
      })
    }
    if (Array.isArray(input.lines)) {
      lines = (input.lines as { id?: string; name?: string; price?: number; catalogId?: string | null; partsMaterials?: boolean }[]).map((line) => {
        const previous = existing?.lines.find((item) => item.id === line.id)
        const price = linePriceOf(line.price)
        const catalogId = previous?.catalogId ?? (line.catalogId ? String(line.catalogId) : null)
        const item = catalogId ? data.catalog.find((entry) => entry.id === catalogId) : undefined
        const standard = item?.price ?? previous?.standardPrice ?? null
        const quantity = Number((line as { quantity?: number }).quantity ?? previous?.quantity ?? 1)
        const partsMaterials = typeof line.partsMaterials === 'boolean'
          ? line.partsMaterials
          : previous?.partsMaterials ?? isMaterialsCategory(item?.category)
        return {
          id: previous?.id ?? uid('line'),
          catalogId,
          name: text(line.name, 80) || previous?.name || 'Service',
          description: text((line as { description?: string }).description, 1000) || previous?.description || item?.description || '',
          price,
          quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
          unit: previous?.unit || item?.unit || 'job',
          standardPrice: standard,
          changedFromStandard: !catalogId || (standard != null && price !== standard) || quantity !== 1,
          partsMaterials,
          checklist: previous?.checklist ?? checklistFrom(item?.checklist ?? ['Walk the job', 'Before and after photos', 'Customer walkthrough']),
        }
      })
      if (lines.length === 0) throw new HttpError(400, 'Pick at least one service.')
    }
    if (lines.length === 0) throw new HttpError(400, 'Pick at least one service.')
    return {
      id: existing?.id ?? uid('job'),
      customerId,
      techId,
      date,
      start,
      end,
      status,
      source,
      lines,
      customerNotes: input.customerNotes === undefined ? existing?.customerNotes ?? '' : text(input.customerNotes, 500),
      officeNotes: input.officeNotes === undefined ? existing?.officeNotes ?? '' : text(input.officeNotes, 500),
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      paySignName: existing?.paySignName ?? '',
      paySignDataUrl: existing?.paySignDataUrl ?? '',
      paySignedAt: existing?.paySignedAt ?? null,
      paySignIp: existing?.paySignIp ?? '',
      signedTotal: existing?.signedTotal ?? null,
      originalLines: existing?.originalLines ?? [],
      recordedByName: existing?.recordedByName || actorStamp().recordedByName,
      recordedByUserId: existing?.recordedByUserId ?? actorStamp().recordedByUserId,
      updatedAt: new Date().toISOString(),
      payTerms: existing?.payTerms ?? null,
      onMyWaySentAt: existing?.onMyWaySentAt ?? null,
      onMyWayTexted: existing?.onMyWayTexted ?? false,
      onMyWayEmailed: existing?.onMyWayEmailed ?? false,
      onMyWayTextSkip: existing?.onMyWayTextSkip ?? '',
      onMyWayEmailSkip: existing?.onMyWayEmailSkip ?? '',
      arrivedAt: existing?.arrivedAt ?? null,
      completedAt: existing?.completedAt ?? null,
      jobNumber: existing?.jobNumber ?? null,
      estimateSignToken: existing?.estimateSignToken ?? '',
      ...(existing?.estimateSignCreatedAt ? { estimateSignCreatedAt: existing.estimateSignCreatedAt } : {}),
      estimateSignUrl: existing?.estimateSignUrl ?? '',
      estimateRemoteId: existing?.estimateRemoteId ?? '',
      estimateRemoteNumber: existing?.estimateRemoteNumber ?? '',
      estimateRemoteStatus: existing?.estimateRemoteStatus ?? '',
      routeOrder: existing?.routeOrder,
      ...(existing?.unpricedCustomLineIds ? { unpricedCustomLineIds: existing.unpricedCustomLineIds } : {}),
    }
  }

  async createJob(input: Record<string, unknown>) {
    dispatchOnly()
    if (currentViewer()?.role === 'dispatcher') input = dispatcherNewJobInput(input)
    return this.update(async (data) => {
      let createInput = input
      const customItems = currentViewer()?.role === 'dispatcher' && Array.isArray(input.customItems)
        ? input.customItems as Record<string, unknown>[]
        : []
      if (customItems.length) {
        const catalogLines = (input.catalogIds as string[]).map((catalogId) => {
          const item = must(data.catalog.find((entry) => entry.id === catalogId), 'That service is not in the catalog.')
          return { catalogId: item.id, name: item.name, description: item.description, price: item.price, quantity: 1 }
        })
        createInput = { ...input, lines: [...catalogLines, ...customItems] }
        delete createInput.catalogIds
        delete createInput.customItems
      }
      const job = this.jobFrom(data, createInput)
      if (customItems.length) {
        job.unpricedCustomLineIds = job.lines.slice(job.lines.length - customItems.length).map((line) => line.id)
      }
      job.jobNumber = nextJobNumber(data.jobs)
      data.jobs.push(job)
      const customer = data.customers.find((c) => c.id === job.customerId)
      await highlevel.pushContact({ name: customer?.name ?? '', phone: customer?.phone ?? '' })
      await noteCalendar(data, job, 'create')
      data.activity.push({ id: uid('act'), jobId: job.id, text: 'Job created in the demo. Calendar stayed in dry-run. Nothing was written to Google.', createdAt: new Date().toISOString() })
      return clone(job)
    })
  }

  async updateJob(id: string, input: Record<string, unknown>) {
    dispatchOnly()
    const viewer = currentViewer()
    const patch = viewer?.role === 'dispatcher'
      ? dispatcherJobPatch(input)
      : input
    let bgSync: { data: StoreData; job: Job } | null = null
    const saved = await this.update(async (data) => {
      const index = data.jobs.findIndex((job) => job.id === id)
      if (index < 0) throw new HttpError(404, 'Job not found.')
      const before = data.jobs[index]
      const previousPrice = jobPrice(before)
      const linkBefore = snapshotEstimateLink(data, before)
      const job = this.jobFrom(data, patch, before)
      data.jobs[index] = job
      clearChangedEstimateLink(data, job, linkBefore)
      const nextPrice = jobPrice(job)
      if (previousPrice !== nextPrice) audit(data, 'price_change', `Job ${job.id} price changed from ${previousPrice.toFixed(2)} to ${nextPrice.toFixed(2)}.`)
      await noteCalendar(data, job, 'update')
      const movedTime = before.date !== job.date || before.start !== job.start || before.end !== job.end
      const movedTech = before.techId !== job.techId
      if (movedTime) {
        const customer = data.customers.find((entry) => entry.id === job.customerId)
        const actor = currentViewer()?.name || 'Office'
        data.activity.push({
          id: uid('act'),
          jobId: job.id,
          text: `${actor} moved ${customer?.name ?? 'the customer'} to ${job.date} ${job.start}.`,
          createdAt: new Date().toISOString(),
        })
      }
      if (movedTech) {
        const tech = data.techs.find((entry) => entry.id === job.techId)
        const customer = data.customers.find((entry) => entry.id === job.customerId)
        const actor = currentViewer()?.name || 'Office'
        const first = tech ? techShortName(tech.name, 'Unassigned') : 'Unassigned'
        audit(data, 'assign', `${actor} moved ${customer?.name ?? job.id} to ${first}.`)
        data.activity.push({
          id: uid('act'),
          jobId: job.id,
          text: `${actor} moved ${customer?.name ?? 'the customer'} to ${first}.`,
          createdAt: new Date().toISOString(),
        })
      }
      const copy = clone(job)
      if (movedTime || movedTech) {
        bgSync = { data: { ...data, crmLinks: clone(data.crmLinks ?? []), jobs: [copy] }, job: copy }
      }
      return copy
    })
    if (bgSync) {
      const target = bgSync as { data: StoreData; job: Job }
      void syncAppointmentAssignment(target.data, target.job, process.env).catch((error) => {
        bootLog('highlevel-assign-sync', { jobId: target.job.id, status: 'error', message: bootErrorMessage(error) })
      })
    }
    return saved
  }

  async reorderRoute(input: { techId?: string; date?: string; jobIds?: unknown }) {
    dispatchOnly()
    const techId = text(input.techId, 40)
    const date = text(input.date, 10)
    const jobIds = Array.isArray(input.jobIds) ? input.jobIds.map((id) => String(id)) : []
    if (!techId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || jobIds.length === 0) throw new HttpError(400, 'Pick a technician, a date, and the stop order.')
    return this.update(async (data) => {
      must(data.techs.find((tech) => tech.id === techId), 'Pick a technician.')
      const stops = data.jobs.filter((job) => job.techId === techId && job.date === date)
      if (jobIds.length !== stops.length || jobIds.some((id) => !stops.some((job) => job.id === id))) {
        throw new HttpError(400, 'The stop order has to include every job for that technician on that day.')
      }
      const ordered = jobIds.map((id) => must(stops.find((job) => job.id === id), 'Job not found.'))
      const starts = ordered.map((job) => job.start).sort()
      ordered.forEach((job, index) => {
        const duration = minutesBetween(job.start, job.end)
        job.start = starts[index] ?? job.start
        job.end = addMinutes(job.start, duration)
        job.routeOrder = index + 1
        job.updatedAt = new Date().toISOString()
      })
      const tech = data.techs.find((entry) => entry.id === techId)
      const actor = currentViewer()?.name || 'Office'
      data.activity.push({
        id: uid('act'),
        jobId: ordered[0]?.id ?? null,
        text: `${actor} reordered ${tech?.name ?? 'the technician'}'s route.`,
        createdAt: new Date().toISOString(),
      })
      const copies = ordered.map((job) => clone(job))
      const links = clone(data.crmLinks ?? [])
      const snap = { ...data, crmLinks: links, jobs: copies }
      queueMicrotask(() => {
        void (async () => {
          for (const job of copies) {
            await syncAppointmentAssignment(snap, job, process.env).catch((error) => {
              bootLog('highlevel-reorder-sync', { jobId: job.id, status: 'error', message: bootErrorMessage(error) })
            })
          }
        })()
      })
      return { ok: true as const, jobIds }
    })
  }

  async saveTechHome(id: string, input: { homeAddress?: unknown }) {
    ownerOnly()
    const homeAddress = text(input.homeAddress, 160)
    if (!homeAddress) {
      return this.update((data) => {
        const tech = must(data.techs.find((entry) => entry.id === id), 'Technician not found.')
        tech.homeAddress = ''
        tech.homeLat = null
        tech.homeLng = null
        return clone(tech)
      })
    }
    const point = await lookupGeocode(homeAddress)
    return this.update((data) => {
      const tech = must(data.techs.find((entry) => entry.id === id), 'Technician not found.')
      tech.homeAddress = homeAddress
      tech.homeLat = point.lat
      tech.homeLng = point.lng
      audit(data, 'tech_home', `Home base saved for ${tech.name}.`)
      return clone(tech)
    })
  }

  async suggestRoute(techIdRaw: string, dateRaw: string) {
    optimizeOnly()
    const techId = text(techIdRaw, 40)
    const date = text(dateRaw, 10)
    if (!techId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'Pick a technician and a date.')
    const snapshot = await this.read((data) => {
      const tech = must(data.techs.find((entry) => entry.id === techId), 'Technician not found.')
      const jobs = data.jobs
        .filter((job) => job.techId === techId && job.date === date)
        .sort((a, b) => (a.routeOrder ?? 99) - (b.routeOrder ?? 99) || a.start.localeCompare(b.start))
      const stops: OptimizeStop[] = []
      for (const job of jobs) {
        const customer = data.customers.find((entry) => entry.id === job.customerId)
        if (!customer || needsGeocode(customer.lat, customer.lng)) continue
        stops.push({ id: job.id, lat: customer.lat, lng: customer.lng, start: job.start, end: job.end })
      }
      return {
        techName: tech.name,
        home: techHome(tech),
        stops,
        currentIds: jobs.map((job) => job.id),
        newDay: jobs.some((job) => job.routeOrder == null),
      }
    })
    const suggestion = await buildSuggestion(snapshot.home, snapshot.stops)
    const conflict = timesConflict(snapshot.stops, suggestion.jobIds, suggestion.matrix, snapshot.home)
    return {
      techId,
      date,
      techName: snapshot.techName,
      jobIds: suggestion.jobIds,
      currentIds: snapshot.currentIds,
      source: suggestion.source,
      timesConflict: conflict,
      newDay: snapshot.newDay,
      endsNearHome: suggestion.endsNearHome,
      note: conflict
        ? 'Booked times stay as they are. This order is a suggestion only.'
        : 'Accepting this order keeps the booked time windows.',
    }
  }

  async acceptOptimizedRoute(input: { techId?: string; date?: string }) {
    optimizeOnly()
    const suggestion = await this.suggestRoute(String(input.techId ?? ''), String(input.date ?? ''))
    if (suggestion.timesConflict) throw new HttpError(400, 'Booked times stay as they are. The suggestion is shown only.')
    return this.reorderRoute({ techId: suggestion.techId, date: suggestion.date, jobIds: suggestion.jobIds })
  }

  async deleteJob(id: string) {
    officeOnly()
    return this.update((data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      data.jobs = data.jobs.filter((entry) => entry.id !== id)
      data.payments = data.payments.filter((entry) => entry.jobId !== id)
      data.links = data.links.filter((entry) => entry.jobId !== id)
      data.messages = data.messages.filter((entry) => entry.jobId !== id)
      data.photos = data.photos.filter((entry) => entry.jobId !== id)
      data.reviews = data.reviews.filter((entry) => entry.jobId !== id)
      data.invoices = (data.invoices ?? []).filter((entry) => entry.jobId !== id)
      data.changeOrders = (data.changeOrders ?? []).filter((entry) => entry.jobId !== id)
      data.documentSends = (data.documentSends ?? []).filter((entry) => entry.jobId !== id)
      data.tapAttempts = (data.tapAttempts ?? []).filter((entry) => entry.jobId !== id)
      for (const estimate of data.estimates) if (estimate.jobId === id) estimate.jobId = null
      data.activity.push({ id: uid('act'), jobId: null, text: `Removed sample job ${job.id}.`, createdAt: new Date().toISOString() })
      return { ok: true as const }
    })
  }

  async markOnMyWay(id: string, input: { resend?: boolean } = {}) {
    let background: { id: string; resend: boolean } | null = null
    const saved = await this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      if (job.status === 'completed' || job.status === 'cancelled') throw new HttpError(400, 'This job is already finished.')
      const resend = input.resend === true
      if (onMyWayAlreadyHandled(job.onMyWaySentAt, resend)) {
        if (job.status === 'scheduled') {
          job.status = 'on_my_way'
          job.updatedAt = new Date().toISOString()
          Object.assign(job, actorStamp())
        }
        const isTech = currentViewer()?.role === 'technician'
        const isMb = job.source === 'mister_brush' || job.onMyWayTextSkip === 'Mister Brush'
        const detail = job.onMyWayPending
          ? 'Sending the On my way text and email.'
          : job.onMyWayTexted || job.onMyWayEmailed
            ? 'Already sent.'
            : isMb
              ? (isTech ? 'Status updated.' : 'No text sent (Mister Brush).')
              : [notSentLine('text', job.onMyWayTextSkip ?? ''), notSentLine('email', job.onMyWayEmailSkip ?? '')].join(' ')
        return { job: clone(job), texted: job.onMyWayTexted, emailed: Boolean(job.onMyWayEmailed), detail, duplicate: true, pending: Boolean(job.onMyWayPending) }
      }
      const customer = data.customers.find((entry) => entry.id === job.customerId)
      const tech = data.techs.find((entry) => entry.id === job.techId)
      const viewerName = currentViewer()?.name ?? ''
      const message = onMyWaySms({
        customerName: customer?.name ?? '',
        techName: tech?.name || viewerName,
        eta: onMyWayEta(data, job),
      })
      const phone = customer?.phone?.trim() ?? ''
      const email = customer?.email?.trim() ?? ''
      const contactId = data.crmLinks?.find((entry) => entry.kind === 'contact' && entry.localId === job.customerId)?.remoteId ?? ''
      const token = process.env.HIGHLEVEL_TOKEN?.trim() ?? ''
      const misterBrush = job.source === 'mister_brush'
      const blocked = isDnd(job)
      const armed = !sampleDataOn() && highlevelSendOn() && Boolean(contactId && token) && !blocked
      const at = new Date().toISOString()
      if (job.status === 'scheduled') job.status = 'on_my_way'
      job.onMyWaySentAt = at
      job.updatedAt = at
      Object.assign(job, actorStamp())
      if (armed) {
        // The CRM contact check, text, and email run after this save returns, so the step is instant.
        // The sent marker above is saved first, so a retry or double tap never sends twice.
        job.onMyWayPending = true
        job.onMyWayTexted = false
        job.onMyWayEmailed = false
        job.onMyWayTextSkip = ''
        job.onMyWayEmailSkip = ''
        background = { id, resend }
        return { job: clone(job), texted: false, emailed: false, detail: 'On my way. Sending the text and email.', duplicate: false, pending: true, message }
      }
      const skipBase = {
        sampleDataOn: sampleDataOn(),
        customerTexts: !sampleDataOn() && highlevelSendOn(),
        customerLinked: Boolean(contactId),
        phone,
        email,
        dnd: blocked,
        misterBrush,
      }
      const textSkip = customerMessageSkip({ ...skipBase, need: 'phone' })
      const emailSkip = customerMessageSkip({ ...skipBase, need: 'email' })
      const textLine = notSentLine('text', textSkip)
      const emailLine = notSentLine('email', emailSkip)
      job.onMyWayPending = false
      job.onMyWayTexted = false
      job.onMyWayEmailed = false
      job.onMyWayTextSkip = textSkip
      job.onMyWayEmailSkip = emailSkip
      data.activity.push({ id: uid('act'), jobId: id, text: textLine, createdAt: at })
      data.activity.push({ id: uid('act'), jobId: id, text: emailLine, createdAt: at })
      await queueCrm(data, {
        kind: 'note_added',
        jobId: id,
        summary: `On my way. ${textLine}. ${emailLine}.`,
        customerContact: customerContactFor(job),
      })
      const isTech = currentViewer()?.role === 'technician'
      const detail = misterBrush
        ? (isTech ? 'Status updated.' : 'No text sent (Mister Brush).')
        : [textLine, emailLine].join(' ')
      return { job: clone(job), texted: false, emailed: false, detail, duplicate: false, pending: false, message }
    })
    if (background) {
      const target = background as { id: string; resend: boolean }
      this.trackBackground(this.deliverOnMyWay(target.id).catch((error) => {
        bootLog('on-my-way-send', { jobId: target.id, status: 'error', message: bootErrorMessage(error) })
      }))
    }
    return saved
  }

  /**
   * Background half of On my way: checks the CRM contact (Mister Brush tag / DND), sends the text and email,
   * and records the result. Runs outside the request and never sends when the contact is Mister Brush or DND.
   */
  private async deliverOnMyWay(id: string) {
    const snap = await this.read((data) => {
      const job = data.jobs.find((entry) => entry.id === id)
      if (!job || !job.onMyWayPending) return null
      const customer = data.customers.find((entry) => entry.id === job.customerId)
      const tech = data.techs.find((entry) => entry.id === job.techId)
      return {
        sentAt: job.onMyWaySentAt,
        customerName: customer?.name ?? '',
        phone: customer?.phone?.trim() ?? '',
        email: customer?.email?.trim() ?? '',
        techName: tech?.name ?? '',
        eta: onMyWayEta(data, job),
        contactId: data.crmLinks?.find((entry) => entry.kind === 'contact' && entry.localId === job.customerId)?.remoteId ?? '',
        misterBrush: job.source === 'mister_brush',
        blocked: isDnd(job),
      }
    })
    if (!snap) return
    const token = process.env.HIGHLEVEL_TOKEN?.trim() ?? ''
    const message = onMyWaySms({ customerName: snap.customerName, techName: snap.techName, eta: snap.eta })
    let phone = snap.phone
    let email = snap.email
    const armed = !sampleDataOn() && highlevelSendOn() && Boolean(snap.contactId && token) && !snap.blocked
    let contactDnd = false
    let contactCheckFailed = false
    if (armed) {
      try {
        const contactRes = await fetch(`https://services.leadconnectorhq.com/contacts/${encodeURIComponent(snap.contactId)}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', Version: '2021-07-28' },
          signal: AbortSignal.timeout(15000),
        })
        if (!contactRes.ok) contactCheckFailed = true
        const contactBody = contactRes.ok ? await contactRes.json().catch(() => ({})) as { contact?: { phone?: string; email?: string; tags?: string[]; dnd?: boolean }; phone?: string; email?: string; tags?: string[]; dnd?: boolean } : {}
        const contact = contactBody.contact ?? contactBody
        if (typeof contact.phone === 'string' && contact.phone.trim()) phone = contact.phone.trim()
        if (typeof contact.email === 'string' && contact.email.trim()) email = contact.email.trim()
        const tags = Array.isArray(contact.tags) ? contact.tags.map(String) : []
        contactDnd = contact.dnd === true || tags.some((tag) => tag.trim().toLowerCase() === 'mister brush')
      } catch {
        contactCheckFailed = true
      }
    }
    // If the CRM contact could not be checked, do not risk texting a Mister Brush customer.
    const skipBase = {
      sampleDataOn: sampleDataOn(),
      customerTexts: !sampleDataOn() && highlevelSendOn(),
      customerLinked: Boolean(snap.contactId),
      phone,
      email,
      dnd: snap.blocked || contactDnd,
      misterBrush: snap.misterBrush,
    }
    let textSkip = contactCheckFailed ? 'Could not check the CRM contact, so nothing was sent. Use Send again.' : customerMessageSkip({ ...skipBase, need: 'phone' })
    let emailSkip = contactCheckFailed ? 'Could not check the CRM contact, so nothing was sent. Use Send again.' : customerMessageSkip({ ...skipBase, need: 'email' })
    let texted = false
    let emailed = false
    if (!textSkip && armed && !contactDnd) {
      try {
        const response = await fetch('https://services.leadconnectorhq.com/conversations/messages', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
          body: JSON.stringify({ type: 'SMS', contactId: snap.contactId, message, fromNumber: '+14704704078', toNumber: phone }),
          signal: AbortSignal.timeout(20000),
        })
        texted = response.ok
        if (!texted) textSkip = 'HighLevel did not accept the message'
      } catch {
        textSkip = 'HighLevel did not accept the message'
      }
    }
    if (!emailSkip && armed && !contactDnd) {
      try {
        const response = await fetch('https://services.leadconnectorhq.com/conversations/messages', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
          body: JSON.stringify({
            type: 'Email',
            contactId: snap.contactId,
            emailFrom: BRAND.email,
            emailTo: email,
            subject: ON_MY_WAY_EMAIL_SUBJECT,
            html: onMyWayEmailHtml(message),
          }),
          signal: AbortSignal.timeout(20000),
        })
        emailed = response.ok
        if (!emailed) emailSkip = 'HighLevel did not accept the message'
      } catch {
        emailSkip = 'HighLevel did not accept the message'
      }
    }
    const textLine = texted ? 'Texted' : notSentLine('text', textSkip)
    const emailLine = emailed ? 'Emailed' : notSentLine('email', emailSkip)
    await this.update(async (data) => {
      const job = data.jobs.find((entry) => entry.id === id)
      if (!job || !job.onMyWayPending || job.onMyWaySentAt !== snap.sentAt) return
      job.onMyWayPending = false
      job.onMyWayTexted = texted
      job.onMyWayEmailed = emailed
      job.onMyWayTextSkip = texted ? '' : textSkip
      job.onMyWayEmailSkip = emailed ? '' : emailSkip
      const at = new Date().toISOString()
      data.activity.push({ id: uid('act'), jobId: id, text: textLine, createdAt: at })
      data.activity.push({ id: uid('act'), jobId: id, text: emailLine, createdAt: at })
      if (contactCheckFailed || (!texted && textSkip === 'HighLevel did not accept the message') || (!emailed && emailSkip === 'HighLevel did not accept the message')) {
        if (!Array.isArray(data.problemReports)) data.problemReports = []
        data.activity.push({ id: uid('act'), jobId: id, text: `Office: On my way message needs a look. ${textLine}. ${emailLine}.`, createdAt: at })
      }
      await queueCrm(data, {
        kind: 'note_added',
        jobId: id,
        summary: `On my way. ${textLine}. ${emailLine}.`,
        customerContact: customerContactFor(job),
      })
    })
  }

  /** Current On my way result, including the text/email outcome once the background send finished. */
  async onMyWayResult(id: string) {
    return this.read((data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      const textLine = job.onMyWayTexted ? 'Texted' : notSentLine('text', job.onMyWayTextSkip ?? '')
      const emailLine = job.onMyWayEmailed ? 'Emailed' : notSentLine('email', job.onMyWayEmailSkip ?? '')
      return { job: clone(job), texted: Boolean(job.onMyWayTexted), emailed: Boolean(job.onMyWayEmailed), detail: [textLine, emailLine].join(' '), pending: Boolean(job.onMyWayPending) }
    })
  }

  async markArrived(id: string) {
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      const at = new Date().toISOString()
      job.status = 'started'
      job.arrivedAt = job.arrivedAt ?? at
      job.updatedAt = at
      Object.assign(job, actorStamp())
      data.activity.push({
        id: uid('act'),
        jobId: id,
        text: `Job started at ${easternClock(at)}.`,
        createdAt: at,
      })
      await queueCrm(data, {
        kind: 'note_added',
        jobId: id,
        summary: `Job started at ${at}.`,
        customerContact: customerContactFor(job),
      })
      await completeIfPaid(data, job, 'Paid job marked completed.')
      return { job: clone(job), arrivedAt: job.arrivedAt }
    })
  }

  /**
   * Customer status from the job's "Update status" menu: Follow up, Call back, Reschedule needed,
   * Not interested / Lost, Cancelled, or cleared. Never sends anything to the customer.
   * Owner, office and dispatcher may update any job; a technician only their own jobs.
   */
  async setCustomerStatus(id: string, input: Record<string, unknown>) {
    const raw = typeof input.status === 'string' ? input.status.trim() : ''
    const clearing = raw === '' || raw === 'clear' || raw === 'cleared' || raw === 'none'
    if (!clearing && !isCustomerUpdateStatus(raw)) throw new HttpError(400, 'Pick Follow up, Call back, Reschedule needed, Not interested / Lost, or Cancelled.')
    const date = text(input.date, 10)
    const time = text(input.time, 5)
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'Use a date like 2026-01-05.')
    if (time && !/^\d{2}:\d{2}$/.test(time)) throw new HttpError(400, 'Use a time like 14:30.')
    if (time && !date) throw new HttpError(400, 'Pick a date for that time.')
    const note = text(input.note, 500)
    const reason = text(input.reason, 300)
    let quotedAmount: number | null = null
    const amountGiven = input.quotedAmount !== undefined && input.quotedAmount !== null && String(input.quotedAmount).trim() !== ''
    if (amountGiven) {
      const amount = Number(String(input.quotedAmount).replace(/[$,\s]/g, ''))
      if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000) throw new HttpError(400, 'Enter the quoted amount as a number.')
      quotedAmount = round2(amount)
    }
    const result = await this.update(async (data) => {
      const viewer = currentViewer()
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      if (viewer && !isDispatchRole(viewer.role)) {
        if (viewer.role !== 'technician') throw new AccessError(403, 'You cannot update this job.')
        ownJob(data, id)
      }
      const now = new Date().toISOString()
      const previous = job.customerUpdate ?? null
      let update: CustomerUpdate | null = null
      if (!clearing) {
        const status = raw as CustomerUpdateStatus
        update = {
          status,
          date: status === 'lost' || status === 'cancelled' ? '' : date,
          time: status === 'lost' || status === 'cancelled' ? '' : time,
          // The dispatcher never sees prices, so her update keeps any amount already quoted.
          quotedAmount: status === 'follow_up' ? (viewer?.role === 'dispatcher' ? (previous?.quotedAmount ?? null) : quotedAmount) : null,
          note,
          reason: status === 'lost' || status === 'cancelled' || status === 'reschedule_needed' ? reason : '',
          updatedAt: now,
          updatedBy: viewer?.name?.trim() || 'Sample demo',
          updatedRole: viewer?.role ?? 'demo',
        }
      }
      job.customerUpdate = update
      job.updatedAt = now
      if (update?.status === 'cancelled' && job.status !== 'cancelled') {
        job.status = 'cancelled'
        job.completedAt = null
      }
      const label = update ? CUSTOMER_UPDATE_LABEL[update.status] : 'cleared'
      const bits = [
        update?.date ? (update.date + (update.time ? ' ' + update.time : '')) : '',
        update?.quotedAmount != null && viewer?.role !== 'dispatcher' ? 'quoted $' + update.quotedAmount.toFixed(2) : '',
        update?.reason ? 'reason: ' + update.reason : '',
        update?.note ? 'note: ' + update.note : '',
      ].filter(Boolean)
      data.activity.push({
        id: uid('act'),
        jobId: id,
        text: 'Customer status: ' + label + (bits.length ? ' (' + bits.join(', ') + ')' : '') + '. No customer text or email was sent.',
        createdAt: now,
      })
      queueCustomerStatusCrm(data, job, update ? update.status : 'cleared', update)
      this.customerStatusCrmWanted = true
      return { job: clone(job), customerUpdate: update }
    })
    return result
  }

  async setStatus(id: string, status: JobStatus) {
    if (!STATUSES.includes(status)) throw new HttpError(400, 'That status is not used.')
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      if (status === 'completed' && job.status === 'completed') return clone(job)
      job.status = status
      job.updatedAt = new Date().toISOString()
      Object.assign(job, actorStamp())
      if (status === 'completed') job.completedAt = job.completedAt ?? job.updatedAt
      else job.completedAt = null
      if (status === 'completed' && job.techId && !settledOutsideApp(job, data)) {
        const tech = data.techs.find((entry) => entry.id === job.techId)
        if (tech) job.payTerms = termsFor(tech, nyDateISO())
      }
      const note = status === 'on_my_way' ? 'Status set to On my way. No text was sent.' : `Status set to ${status.replaceAll('_', ' ')}.`
      data.activity.push({ id: uid('act'), jobId: id, text: note, createdAt: new Date().toISOString() })
      if (status === 'completed' && !completionAlreadyRecorded(data, id)) {
        await queueCrm(data, {
          kind: 'job_completed',
          jobId: id,
          summary: 'Job marked completed.',
          customerContact: customerContactFor(job),
        })
      }
      return clone(job)
    })
  }

  async setCheck(id: string, lineId: string, itemId: string, done: boolean) {
    return this.update((data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      const line = must(job.lines.find((entry) => entry.id === lineId), 'Service line not found.')
      const item = must(line.checklist.find((entry) => entry.id === itemId), 'Checklist item not found.')
      item.done = done
      return clone(job)
    })
  }

  async addPhoto(id: string, input: { kind?: string; label?: string; dataUrl?: string }) {
    const kind: 'before' | 'after' = input.kind === 'after' ? 'after' : input.kind === 'before' ? 'before' : (() => { throw new HttpError(400, 'Photo needs a before or after label.') })()
    const dataUrl = String(input.dataUrl ?? '')
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(dataUrl) || dataUrl.length > 1_800_000) {
      throw new HttpError(400, 'Photo needs to be a small JPEG.')
    }
    return this.update((data) => {
      must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      const photo = {
        id: uid('photo'),
        jobId: id,
        kind,
        label: text(input.label, 40) || (kind === 'before' ? 'Before' : 'After'),
        dataUrl,
        createdAt: new Date().toISOString(),
        ...actorStamp(),
      }
      data.photos.push(photo)
      return clone(photo)
    })
  }

  async recordTap(id: string, input: { amount?: number; tip?: number; outcome?: string; funding?: string }) {
    const outcome = input.outcome === 'declined' ? 'declined' : 'succeeded'
    const tip = tipOf(input.tip)
    const funding = fundingOf(input.funding)
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      requirePayable(job, data)
      const amount = input.amount == null ? jobMoney(data, job).balance : amountOf(input.amount)
      if (outcome === 'succeeded') assertBalance(data, job, amount)
      const reference = `TEST-${outcome === 'succeeded' ? 'TAP' : 'DECLINE'}-${uid('x').slice(-4).toUpperCase()}`
      const charged = outcome === 'succeeded' ? amount : 0
      const fee = outcome === 'succeeded' ? feeFor(charged, 'tap_to_pay', funding) : { surcharge: 0, surchargePercent: 0 }
      const payment = {
        id: uid('pay'),
        jobId: id,
        method: 'tap_to_pay' as const,
        status: outcome === 'succeeded' ? 'succeeded' as const : 'failed' as const,
        amount: charged,
        tip: outcome === 'succeeded' ? tip : 0,
        surcharge: fee.surcharge,
        surchargePercent: fee.surchargePercent,
        reference,
        brand: outcome === 'succeeded' ? 'Visa' : '',
        last4: outcome === 'succeeded' ? '4242' : '',
        createdAt: new Date().toISOString(),
        confirmedAt: null,
        ...actorStamp(),
      }
      data.payments.push(payment)
      if (outcome === 'succeeded') {
        issueInvoice(data, payment)
        audit(data, 'payment', `Tap to Pay test payment ${payment.reference} recorded for $${payment.amount.toFixed(2)}.`)
        await completeIfPaid(data, job, 'Paid job marked completed.')
      }
      data.activity.push({
        id: uid('act'),
        jobId: id,
        text: outcome === 'succeeded' ? `Tap to Pay practice success ${reference}. No card was charged.` : `Tap to Pay practice decline ${reference}. No card was charged.`,
        createdAt: new Date().toISOString(),
      })
      if (outcome === 'succeeded') {
        await queueCrm(data, {
          kind: 'payment_recorded',
          jobId: id,
          summary: `Test Tap to Pay recorded for $${payment.amount.toFixed(2)}. No card was charged.`,
          customerContact: customerContactFor(job),
        })
      }
      return { payment: clone(payment), money: jobMoney(data, job) }
    })
  }

  async recordCash(id: string, input: { amount?: number; tip?: number }) {
    let cashBackground: { jobId: string; amount: number } | null = null
    const tip = tipOf(input.tip)
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      requirePayable(job, data)
      if (!job.techId) throw new HttpError(400, 'Assign a technician before recording cash.')
      const amount = input.amount == null ? jobMoney(data, job).balance : amountOf(input.amount)
      assertBalance(data, job, amount)
      const tech = data.techs.find((entry) => entry.id === job.techId)
      const techName = techShortName(tech?.name)
      const payment = {
        id: uid('pay'),
        jobId: id,
        method: 'cash' as const,
        status: 'succeeded' as const,
        amount,
        tip,
        surcharge: 0,
        surchargePercent: 0,
        reference: `CASH-${uid('x').slice(-4).toUpperCase()}`,
        brand: 'Cash',
        last4: '',
        createdAt: new Date().toISOString(),
        confirmedAt: new Date().toISOString(),
        ...actorStamp(),
      }
      data.payments.push(payment)
      issueInvoice(data, payment)
      audit(data, 'payment', `Cash payment ${payment.reference} recorded for $${payment.amount.toFixed(2)}. Held by ${techName}.`)
      data.activity.push({
        id: uid('act'),
        jobId: id,
        text: `Paid — cash (held by ${techName}). $${payment.amount.toFixed(2)}${tip > 0 ? `, cash tip $${tip.toFixed(2)}` : ''}. No card surcharge.`,
        createdAt: new Date().toISOString(),
      })
      cashBackground = { jobId: id, amount: payment.amount }
      await queueCrm(data, {
        kind: 'payment_recorded',
        jobId: id,
        summary: `Cash payment $${payment.amount.toFixed(2)} held by ${techName}. Tip $${tip.toFixed(2)}.`,
        customerContact: customerContactFor(job),
      })
      await completeIfPaid(data, job, 'Paid job marked completed.')
      return { payment: clone(payment), money: jobMoney(data, job), label: `Paid — cash (held by ${techName})` }
    }).then((saved) => {
      const target = cashBackground as { jobId: string; amount: number } | null
      if (target) this.trackBackground(this.afterCashPayment(target.jobId, target.amount))
      return saved
    })
  }

  /** Cash receipt text/email and the HighLevel job sync, run after the cash payment is saved and returned. */
  private async afterCashPayment(jobId: string, amount: number) {
    try {
      const scratch = await this.read((data) => clone(data))
      const job = scratch.jobs.find((entry) => entry.id === jobId)
      if (job) {
        const before = scratch.activity.length
        await notifyCashReceived(scratch, job, amount)
        const added = scratch.activity.slice(before)
        if (added.length) {
          await this.update((data) => {
            data.activity.push(...added)
          })
        }
      }
    } catch (error) {
      bootLog('cash-receipt-send', { jobId, status: 'error', message: bootErrorMessage(error) })
      await this.update((data) => {
        data.activity.push({ id: uid('act'), jobId, text: 'Office: the cash receipt text/email could not be sent.', createdAt: new Date().toISOString() })
      }).catch(() => undefined)
    }
    try {
      const scratch = await this.read((data) => clone(data))
      const linksBefore = new Set((scratch.crmLinks ?? []).map((link) => `${link.kind}:${link.localId}:${link.remoteId}`))
      const syncBefore = scratch.syncPlan.length
      await syncPilotCrm(scratch, process.env, globalThis.fetch)
      const newLinks = (scratch.crmLinks ?? []).filter((link) => !linksBefore.has(`${link.kind}:${link.localId}:${link.remoteId}`))
      const newSync = scratch.syncPlan.slice(syncBefore)
      if (newLinks.length || newSync.length) {
        await this.update((data) => {
          if (!Array.isArray(data.crmLinks)) data.crmLinks = []
          for (const link of newLinks) {
            if (!data.crmLinks.some((entry) => entry.kind === link.kind && entry.localId === link.localId)) data.crmLinks.push(link)
          }
          data.syncPlan.push(...newSync)
        })
      }
    } catch (error) {
      bootLog('cash-crm-sync', { jobId, status: 'error', message: bootErrorMessage(error) })
    }
  }

  async recordCashHandoff(input: { techId?: string; amount?: number; note?: string; weekStart?: string }) {
    ownerOnly()
    const amount = amountOf(input.amount, 'Cash handed in')
    return this.update((data) => {
      const tech = must(data.techs.find((entry) => entry.id === input.techId), 'Technician not found.')
      const today = nyDateISO()
      const weekday = normalizePayoutWeekday(data.settings.payoutWeekday)
      const explicitWeek = /^\d{4}-\d{2}-\d{2}$/.test(String(input.weekStart ?? '')) ? String(input.weekStart) : ''
      const current = settlementWeek(today, weekday)
      let weekStart = explicitWeek || current.start
      let week = {
        start: weekStart,
        end: addDays(weekStart, 6),
        payoutDate: payoutDateForWeek(addDays(weekStart, 6), weekday),
      }
      let statement = techStatement(data, tech.id, week)
      let held = statement?.cashHeld ?? 0
      if (!explicitWeek && amount - held > 0.001) {
        const thisWeekStart = weekRange(today).start
        if (thisWeekStart !== weekStart) {
          const thisWeek = {
            start: thisWeekStart,
            end: addDays(thisWeekStart, 6),
            payoutDate: payoutDateForWeek(addDays(thisWeekStart, 6), weekday),
          }
          const thisHeld = techStatement(data, tech.id, thisWeek)?.cashHeld ?? 0
          if (amount - thisHeld <= 0.001) {
            weekStart = thisWeekStart
            week = thisWeek
            held = thisHeld
          }
        }
      }
      if (amount - held > 0.001) throw new HttpError(400, 'That is more cash than this technician is holding for this pay week.')
      if (!Array.isArray(data.cashHandoffs)) data.cashHandoffs = []
      const handoff = {
        id: uid('cash'),
        techId: tech.id,
        amount,
        note: text(input.note, 160) || `Cash handed in for the week paid out ${week.payoutDate}.`,
        createdAt: new Date().toISOString(),
        weekStart: week.start,
        weekEnd: week.end,
        payoutDate: week.payoutDate,
        ...actorStamp(),
      }
      data.cashHandoffs.push(handoff)
      audit(data, 'payment', `Cash handed in $${amount.toFixed(2)} from ${tech.name}.`)
      return clone(handoff)
    })
  }

  async sendZelle(id: string, origin: string) {
    if (!/^https?:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin)) throw new HttpError(400, 'Could not build the Zelle QR link.')
    const prep = await this.read((data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      requirePayable(job, data)
      if (isDnd(job)) throw new HttpError(400, 'Mister Brush jobs are do-not-disturb. No text is sent to this customer.')
      if (data.payments.some((payment) => payment.jobId === id && payment.status === 'pending')) {
        throw new HttpError(400, 'A Zelle payment is already waiting on the office.')
      }
      const balance = jobMoney(data, job).balance
      if (balance <= 0) throw new HttpError(400, 'This job is already paid.')
      const customer = data.customers.find((entry) => entry.id === job.customerId)
      const phone = customer?.phone?.trim() ?? ''
      const email = customer?.email?.trim() ?? ''
      const canText = phone.replace(/\D/g, '').length >= 10
      const canEmail = email.includes('@') && !email.toLowerCase().includes('enterprisescrowder')
      const message = zelleSendMessage({
        customerName: customer?.name ?? '',
        amount: balance,
        jobId: job.id,
        jobNumber: job.jobNumber,
        zelleTag: data.settings.zelleContact,
        zelleName: data.settings.zelleName,
      })
      const contactId = data.crmLinks?.find((entry) => entry.kind === 'contact' && entry.localId === job.customerId)?.remoteId ?? ''
      const skip = customerMessageSkip({
        sampleDataOn: sampleDataOn(),
        customerTexts: !sampleDataOn() && highlevelSendOn(),
        customerLinked: Boolean(contactId),
        phone,
        email,
        dnd: isDnd(job),
        misterBrush: job.source === 'mister_brush',
        need: canText || !canEmail ? 'phone' : 'email',
      })
      return { balance, phone, email, canText, canEmail, message, contactId, skip }
    })
    const qr = zelleQrUrl(origin)
    let texted = false
    let emailed = false
    let detail = prep.canText && prep.canEmail ? 'Zelle instructions are ready. Nothing was texted or emailed.' : prep.canEmail ? 'Zelle instructions are ready. Nothing was emailed.' : 'Zelle instructions are ready. Nothing was texted.'
    if (prep.skip) detail = `${detail} ${prep.skip}.`
    if (!prep.skip && !sampleDataOn() && highlevelSendOn() && (prep.canText || prep.canEmail)) {
      const token = process.env.HIGHLEVEL_TOKEN?.trim() ?? ''
      if (prep.contactId && token) {
        // Owner rule (Dec 28, 2026): when the customer has an email, always send it to both text and email.
        const lines: string[] = []
        if (prep.canText) {
          try {
            const response = await timedFetch(globalThis.fetch, 15_000)('https://services.leadconnectorhq.com/conversations/messages', {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
              body: JSON.stringify({
                type: 'SMS',
                contactId: prep.contactId,
                message: prep.message,
                attachments: [qr],
                fromNumber: '+14704704078',
                toNumber: prep.phone,
              }),
            })
            texted = response.ok
            lines.push(texted ? 'Zelle instructions texted from (470) 470-4078.' : 'The Zelle instructions were not texted.')
          } catch {
            lines.push('The Zelle instructions could not be texted (timeout). Try again.')
          }
        }
        if (prep.canEmail) {
          try {
            const response = await timedFetch(globalThis.fetch, 15_000)('https://services.leadconnectorhq.com/conversations/messages', {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
              body: JSON.stringify({
                type: 'Email',
                contactId: prep.contactId,
                emailFrom: BRAND.email,
                emailTo: prep.email,
                subject: 'Your Express Air Solutions Zelle payment',
                html: `<p>${prep.message.replaceAll('\n', '<br>')}</p><p><img src="${qr}" alt="Zelle QR code"></p>`,
                attachments: [qr],
              }),
            })
            emailed = response.ok
            lines.push(emailed ? 'Zelle instructions emailed from support@expressairsolutions.com.' : 'The Zelle instructions were not emailed.')
          } catch {
            lines.push('The Zelle instructions could not be emailed (timeout). Try again.')
          }
        }
        detail = lines.join(' ') || detail
        if (!texted && !emailed && lines.length) detail += ' Nothing was sent.'
      }
    }
    const sent = texted || emailed
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      if (sent && !data.payments.some((payment) => payment.jobId === id && payment.status === 'pending')) {
        const prefix = sampleDataOn() ? 'TEST-ZELLE' : 'ZELLE'
        const payment = {
          id: uid('pay'),
          jobId: id,
          method: 'zelle' as const,
          status: 'pending' as const,
          amount: prep.balance,
          tip: 0,
          surcharge: 0,
          surchargePercent: 0,
          reference: `${prefix}-${uid('x').slice(-4).toUpperCase()}`,
          brand: 'Zelle',
          last4: '',
          createdAt: new Date().toISOString(),
          confirmedAt: null,
          ...actorStamp(),
        }
        data.payments.push(payment)
        audit(data, 'payment', `Zelle ${payment.reference} sent and marked waiting for ${payment.amount.toFixed(2)}.`)
        await queueCrm(data, {
          kind: 'payment_recorded',
          jobId: id,
          summary: `Zelle sent, waiting for the office to confirm ${payment.amount.toFixed(2)}.`,
          customerContact: customerContactFor(job),
        })
      }
      data.activity.push({
        id: uid('act'),
        jobId: id,
        text: sent ? 'Zelle sent, waiting for the office to confirm.' : detail,
        createdAt: new Date().toISOString(),
      })
      return { texted, emailed, detail, waiting: sent, message: prep.message, qrUrl: qr, money: jobMoney(data, job) }
    })
  }

  async recordZelle(id: string, input: { amount?: number; tip?: number }) {
    const tip = tipOf(input.tip)
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      requirePayable(job, data)
      if (data.payments.some((p) => p.jobId === id && p.status === 'pending')) {
        throw new HttpError(400, 'A Zelle payment is already waiting on the office.')
      }
      const amount = input.amount == null ? jobMoney(data, job).balance : amountOf(input.amount)
      assertBalance(data, job, amount)
      const payment = {
        id: uid('pay'),
        jobId: id,
        method: 'zelle' as const,
        status: 'pending' as const,
        amount,
        tip,
        surcharge: 0,
        surchargePercent: 0,
        reference: `TEST-ZELLE-${uid('x').slice(-4).toUpperCase()}`,
        brand: 'Zelle',
        last4: '',
        createdAt: new Date().toISOString(),
        confirmedAt: null,
        ...actorStamp(),
      }
      data.payments.push(payment)
      audit(data, 'payment', `Zelle ${payment.reference} marked pending for $${payment.amount.toFixed(2)}.`)
      data.activity.push({
        id: uid('act'),
        jobId: id,
        text: 'Zelle marked pending. The office still needs to check the bank.',
        createdAt: new Date().toISOString(),
      })
      await queueCrm(data, {
        kind: 'payment_recorded',
        jobId: id,
        summary: `Zelle for $${payment.amount.toFixed(2)} is pending. The office has not confirmed the deposit.`,
        customerContact: customerContactFor(job),
      })
      return { payment: clone(payment), money: jobMoney(data, job) }
    })
  }

  async receiveZelle(id: string, input: { amount?: number }) {
    officeOnly()
    let zelleBackground: { jobId: string; amount: number } | null = null
    return this.update(async (data) => {
      const saved = await confirmZelleInData(data, id, input.amount)
      zelleBackground = { jobId: id, amount: saved.amount }
      return { payment: clone(saved.payment), money: jobMoney(data, must(data.jobs.find((entry) => entry.id === id), 'Job not found.')), paid: saved.paid }
    }).then((saved) => {
      const target = zelleBackground as { jobId: string; amount: number } | null
      if (target) this.trackBackground(this.afterZelleReceived(target.jobId, target.amount))
      return saved
    })
  }

  /** Zelle receipt text/email, sent after the office confirmation is saved and returned. */
  private async afterZelleReceived(jobId: string, amount: number) {
    try {
      const scratch = await this.read((data) => clone(data))
      const job = scratch.jobs.find((entry) => entry.id === jobId)
      if (!job) return
      const before = scratch.activity.length
      await notifyZelleReceived(scratch, job, amount)
      const added = scratch.activity.slice(before)
      if (added.length) await this.update((data) => { data.activity.push(...added) })
    } catch (error) {
      bootLog('zelle-receipt-send', { jobId, status: 'error', message: bootErrorMessage(error) })
      await this.update((data) => {
        data.activity.push({ id: uid('act'), jobId, text: 'Office: the Zelle receipt text/email could not be sent.', createdAt: new Date().toISOString() })
      }).catch(() => undefined)
    }
  }

  async sendPayLink(id: string, origin: string) {
    if (!/^https?:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin)) throw new HttpError(400, 'Could not build the pay link.')
    const prep = await this.update((data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      requirePayable(job, data)
      if (isDnd(job)) throw new HttpError(400, 'Mister Brush jobs are do-not-disturb. No text is sent to this customer.')
      const balance = jobMoney(data, job).balance
      if (balance <= 0) throw new HttpError(400, 'This job is already paid.')
      let link = data.links.find((entry) => entry.jobId === id)
      if (!link) {
        link = { token: uid('pay'), jobId: id, amount: balance, createdAt: new Date().toISOString(), sentVia: null, sentAt: null }
        data.links.push(link)
      } else {
        link.amount = balance
      }
      const url = `${origin}/pay/${link.token}`
      const customer = data.customers.find((entry) => entry.id === job.customerId)
      const phone = customer?.phone?.trim() ?? ''
      const email = customer?.email?.trim() ?? ''
      const canText = phone.replace(/\D/g, '').length >= 10
      const canEmail = email.includes('@') && !email.toLowerCase().includes('enterprisescrowder')
      const contactId = data.crmLinks?.find((entry) => entry.kind === 'contact' && entry.localId === job.customerId)?.remoteId ?? ''
      const skip = customerMessageSkip({
        sampleDataOn: sampleDataOn(),
        customerTexts: !sampleDataOn() && highlevelSendOn(),
        customerLinked: Boolean(contactId),
        phone,
        email,
        dnd: isDnd(job),
        misterBrush: job.source === 'mister_brush',
        need: canText || !canEmail ? 'phone' : 'email',
      })
      const message = payLinkSms({
        customerName: customer?.name ?? '',
        amount: balance,
        url,
        jobId: job.id,
        jobNumber: job.jobNumber,
        zelleTag: data.settings.zelleContact,
        zelleName: data.settings.zelleName,
      })
      return { token: link.token, url, phone, email, canText, canEmail, contactId, skip, message }
    })
    let texted = false
    let emailed = false
    let detail = prep.canText && prep.canEmail ? 'Pay link is ready. Nothing was texted or emailed.' : prep.canEmail ? 'Pay link is ready. Nothing was emailed.' : 'Pay link is ready. Nothing was texted.'
    if (prep.skip) detail = `${detail} ${prep.skip}.`
    if (!prep.skip && !sampleDataOn() && highlevelSendOn() && (prep.canText || prep.canEmail)) {
      const token = process.env.HIGHLEVEL_TOKEN?.trim() ?? ''
      if (prep.contactId && token) {
        // Owner rule (Dec 28, 2026): when the customer has an email, always send it to both text and email.
        const lines: string[] = []
        if (prep.canText) {
          try {
            const response = await timedFetch(globalThis.fetch, 15_000)('https://services.leadconnectorhq.com/conversations/messages', {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
              body: JSON.stringify({
                type: 'SMS',
                contactId: prep.contactId,
                message: prep.message,
                fromNumber: '+14704704078',
                toNumber: prep.phone,
              }),
            })
            texted = response.ok
            lines.push(texted ? 'Pay link texted from (470) 470-4078.' : 'The pay link was not texted.')
          } catch {
            lines.push('The pay link could not be texted (timeout). Try again.')
          }
        }
        if (prep.canEmail) {
          try {
            const response = await timedFetch(globalThis.fetch, 15_000)('https://services.leadconnectorhq.com/conversations/messages', {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
              body: JSON.stringify({
                type: 'Email',
                contactId: prep.contactId,
                emailFrom: BRAND.email,
                emailTo: prep.email,
                subject: 'Your Express Air Solutions payment link',
                html: `<p>${prep.message.replaceAll('\n', '<br>')}</p>`,
              }),
            })
            emailed = response.ok
            lines.push(emailed ? 'Pay link emailed from support@expressairsolutions.com.' : 'The pay link was not emailed.')
          } catch {
            lines.push('The pay link could not be emailed (timeout). Try again.')
          }
        }
        detail = lines.join(' ') || detail
        if (!texted && !emailed && lines.length) detail += ' Nothing was sent.'
      }
    }
    return this.update((data) => {
      const link = must(data.links.find((entry) => entry.token === prep.token), 'Payment link not found.')
      const sentAt = new Date().toISOString()
      if (texted || emailed) {
        link.sentVia = emailed ? 'email' : 'sms'
        link.sentAt = sentAt
      }
      data.activity.push({
        id: uid('act'),
        jobId: id,
        text: detail,
        createdAt: sentAt,
      })
      return { link: clone(link), url: prep.url, texted, emailed, detail }
    })
  }

  async resolvePayment(paymentId: string, action: 'confirm' | 'clear') {
    if (action === 'confirm' || action === 'clear') officeOnly()
    let zelleBackground: { jobId: string; amount: number } | null = null
    return this.update(async (data) => {
      const payment = must(data.payments.find((entry) => entry.id === paymentId), 'Payment not found.')
      if (payment.status !== 'pending') throw new HttpError(400, 'That payment is not waiting on the bank.')
      if (action === 'confirm') {
        const signed = data.jobs.find((entry) => entry.id === payment.jobId)
        if (signed) requirePayable(signed, data)
        payment.status = 'succeeded'
        payment.confirmedAt = new Date().toISOString()
        data.activity.push({
          id: uid('act'),
          jobId: payment.jobId,
          text: 'Office confirmed the Zelle deposit against the bank. Sample only.',
          createdAt: new Date().toISOString(),
        })
        const job = data.jobs.find((entry) => entry.id === payment.jobId)
        issueInvoice(data, payment)
        if (job) zelleBackground = { jobId: job.id, amount: payment.amount }
        audit(data, 'zelle_confirm', `Zelle ${payment.reference} confirmed for $${payment.amount.toFixed(2)}.`)
        await queueCrm(data, {
          kind: 'payment_recorded',
          jobId: payment.jobId,
          summary: 'Office confirmed the Zelle deposit. The bank check stays in this app until the CRM is connected.',
          customerContact: customerContactFor(job),
        })
        if (job) await completeIfPaid(data, job, 'Paid job marked completed.')
      } else {
        payment.status = 'failed'
        data.activity.push({
          id: uid('act'),
          jobId: payment.jobId,
          text: 'Zelle hold cleared. It was not marked paid.',
          createdAt: new Date().toISOString(),
        })
      }
      const job = must(data.jobs.find((entry) => entry.id === payment.jobId), 'Job not found.')
      return { payment: clone(payment), money: jobMoney(data, job) }
    }).then((saved) => {
      const target = zelleBackground as { jobId: string; amount: number } | null
      if (target) this.trackBackground(this.afterZelleReceived(target.jobId, target.amount))
      return saved
    })
  }

  async ensureLink(id: string) {
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      requirePayable(job, data)
      const balance = jobMoney(data, job).balance
      if (balance <= 0) throw new HttpError(400, 'This job is already paid.')
      let link = data.links.find((entry) => entry.jobId === id)
      if (!link) {
        link = { token: uid('pay'), jobId: id, amount: balance, createdAt: new Date().toISOString(), sentVia: null, sentAt: null }
        data.links.push(link)
      } else {
        link.amount = balance
      }
      await highlevel.createPaymentLink({ jobId: id, amount: balance })
      return clone(link)
    })
  }

  async markLinkSent(token: string, via: 'sms' | 'email') {
    if (via !== 'sms' && via !== 'email') throw new HttpError(400, 'Choose text or email.')
    return this.update(async (data) => {
      const link = must(data.links.find((entry) => entry.token === token), 'Pay link not found.')
      const job = must(data.jobs.find((entry) => entry.id === link.jobId), 'Job not found.')
      ownJob(data, job.id)
      requirePayable(job, data)
      if (isDnd(job)) {
        throw new HttpError(400, 'Mister Brush jobs are do-not-disturb. No text or email is sent to this customer.')
      }
      link.sentVia = via
      link.sentAt = new Date().toISOString()
      await highlevel.createInvoice({ jobId: job.id, amount: link.amount })
      data.activity.push({
        id: uid('act'),
        jobId: job.id,
        text: via === 'sms' ? 'Test pay link recorded as a text. Nothing was actually sent.' : 'Test pay link recorded as an email. Nothing was actually sent.',
        createdAt: new Date().toISOString(),
      })
      return clone(link)
    })
  }

  payView(token: string) {
    return this.read((data) => this.publicPay(data, token))
  }

  async signPay(token: string, input: { signatureName?: string; signatureDataUrl?: string }) {
    const signatureName = text(input.signatureName, 80)
    const signatureDataUrl = String(input.signatureDataUrl ?? '')
    if (!signatureName) throw new HttpError(400, 'Type your name before paying.')
    if (!signatureDataUrl.startsWith('data:image/')) throw new HttpError(400, 'Add a signature first.')
    if (signatureDataUrl.length > 500_000) throw new HttpError(400, 'Signature file is too large.')
    return this.update((data) => {
      const link = must(data.links.find((entry) => entry.token === token), 'This pay link is not in the sample data.')
      const job = must(data.jobs.find((entry) => entry.id === link.jobId), 'Job not found.')
      job.paySignName = signatureName
      job.paySignDataUrl = signatureDataUrl
      job.paySignedAt = new Date().toISOString()
      stampSigned(job)
      data.activity.push({
        id: uid('act'),
        jobId: job.id,
        text: `Customer signed the pay page as ${signatureName}.`,
        createdAt: job.paySignedAt,
      })
      return this.publicPay(data, token)
    })
  }

  async signJob(id: string, input: { signatureName?: string; signatureDataUrl?: string }) {
    const signatureName = text(input.signatureName, 80)
    const signatureDataUrl = String(input.signatureDataUrl ?? '')
    if (!signatureName) throw new HttpError(400, 'Type your name before paying.')
    if (!signatureDataUrl.startsWith('data:image/')) throw new HttpError(400, 'Add a signature first.')
    if (signatureDataUrl.length > 500_000) throw new HttpError(400, 'Signature file is too large.')
    return this.update((data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      const unpriced = unpricedCustomItem(job)
      if (unpriced) throw new HttpError(400, 'Set a price for ' + unpriced.name + ' before signing.')
      job.paySignName = signatureName
      job.paySignDataUrl = signatureDataUrl
      job.paySignedAt = new Date().toISOString()
      stampSigned(job)
      data.activity.push({
        id: uid('act'),
        jobId: job.id,
        text: `Customer signed the service agreement as ${signatureName}.`,
        createdAt: job.paySignedAt,
      })
      return { signed: true as const, signatureName }
    })
  }

  async invoiceForToken(token: string) {
    return this.withInvoiceSignature(await this.read((data) => {
      const link = must(data.links.find((entry) => entry.token === token), 'This pay link is not in the sample data.')
      const invoice = [...(data.invoices ?? [])].reverse().find((entry) => entry.jobId === link.jobId)
      if (!invoice) throw new HttpError(404, 'No invoice is ready for this job yet.')
      return this.invoiceSnapshot(data, invoice)
    }))
  }

  async invoiceById(id: string) {
    return this.withInvoiceSignature(await this.read((data) => {
      const invoice = must((data.invoices ?? []).find((entry) => entry.id === id), 'Invoice not found.')
      const job = must(data.jobs.find((entry) => entry.id === invoice.jobId), 'Job not found.')
      ownJob(data, job.id)
      return this.invoiceSnapshot(data, invoice)
    }))
  }

  private invoiceSnapshot(data: StoreData, invoice: Invoice) {
    const job = data.jobs.find((entry) => entry.id === invoice.jobId)
    return {
      view: this.invoiceView(data, invoice),
      context: job ? clone({ jobs: [job], customers: data.customers.filter((entry) => entry.id === job.customerId), estimates: data.estimates.filter((entry) => entry.jobId === job.id) }) as unknown as StoreData : null,
    }
  }

  private async withInvoiceSignature(snapshot: { view: ReturnType<Store['invoiceView']>; context: StoreData | null }) {
    const context = snapshot.context
    if (!context) return snapshot.view
    const signature = await resolveInvoiceSignature(context, context.jobs[0])
    if (!signature.signed) return snapshot.view
    return { ...snapshot.view, signatureName: signature.name, signatureDataUrl: signature.image, signedAt: signature.signedAt }
  }

  private invoiceView(data: StoreData, invoice: Invoice) {
    const job = data.jobs.find((entry) => entry.id === invoice.jobId)
    const payments = data.payments.filter((payment) => payment.jobId === invoice.jobId && payment.status === 'succeeded')
    return {
      ...clone(invoice),
      jobCode: job ? jobCode(job) : invoice.number,
      originalLines: job?.originalLines?.length ? job.originalLines : invoice.lines,
      changeOrders: (data.changeOrders ?? []).filter((order) => order.jobId === invoice.jobId).map((order) => ({
        number: order.number,
        status: order.status,
        added: order.added,
        removed: order.removed,
        changed: order.changed,
        previousTotal: order.previousTotal,
        newTotal: order.newTotal,
        signedAt: order.signedAt,
        signatureName: order.signatureName,
      })),
      paymentsReceived: payments.map((payment) => ({
        amount: Math.round((payment.amount + Math.max(0, payment.surcharge - (payment.surchargeRefunded ?? 0)) + payment.tip) * 100) / 100,
        method: methodLabel(payment.method),
        createdAt: payment.createdAt,
        reference: payment.reference,
      })),
      disclosureVisible: surchargePlan().disclosureVisible,
      paid: payments.length > 0,
      photos: data.photos.filter((photo) => photo.jobId === invoice.jobId).map((photo) => ({
        id: photo.id,
        kind: photo.kind,
        label: photo.label,
        dataUrl: photo.dataUrl,
      })),
      methodLabel: methodLabel(invoice.method),
      phone: BRAND.phone,
      email: BRAND.email,
      business: BRAND.name,
      legalName: BRAND.legalName,
      reviewUrl: data.settings.reviewUrl || REVIEW_URL,
      showReview: invoice.delivery !== 'suppressed',
      ...localViewSignature(data, invoice, job),
      estimateNumber: job?.estimateRemoteNumber || '',
      changeOrderSignatures: invoiceChangeSignatures(data, invoice.jobId),
    }
  }

  async payToken(token: string, body: Record<string, unknown>) {
    assertNoCardFields(body)
    const method = body.method
    if (method === 'check' || method === 'cheque') throw new HttpError(400, 'Checks are not accepted.')
    if (typeof method === 'string' && isDroppedPayMethod(method)) {
      throw new HttpError(400, 'That payment method is not offered.')
    }
    if (!LINK_METHODS.includes(method as PayMethod)) {
      throw new HttpError(400, 'Choose a payment method on this page, or Zelle.')
    }
    if (method === 'zelle') return this.payLinkZelle(token, body.tip)
    const outcome = body.outcome === 'failed' ? 'failed' : 'succeeded'
    const tip = tipOf(body.tip)
    const last4 = method === 'card' && /^\d{4}$/.test(String(body.last4 ?? '')) ? String(body.last4) : ''
    const needsFunding = CARD_METHODS.includes(method as PayMethod) || method === 'amazon_pay'
    const funding = needsFunding ? fundingOf(body.funding) : 'non_card'
    if (needsFunding && funding === 'unknown' && outcome === 'succeeded') {
      throw new HttpError(400, 'Choose credit, debit, or prepaid before paying.')
    }
    return this.update(async (data) => {
      const view = this.publicPay(data, token)
      const job = must(data.jobs.find((entry) => entry.id === view.jobId), 'Job not found.')
      requirePayable(job, data)
      if (view.held) throw new HttpError(409, 'A payment is already waiting. This link is paused.')
      if (view.balance <= 0) return { alreadyPaid: true as const, view }
      if (outcome === 'failed') {
        data.payments.push({
          id: uid('pay'),
          jobId: view.jobId,
          method: method as PayMethod,
          status: 'failed',
          amount: 0,
          tip: 0,
          surcharge: 0,
          surchargePercent: 0,
          reference: `TEST-DECLINE-${uid('x').slice(-4).toUpperCase()}`,
          brand: '',
          last4: '',
          createdAt: new Date().toISOString(),
          confirmedAt: null,
        ...actorStamp(),
        })
        data.activity.push({ id: uid('act'), jobId: view.jobId, text: 'Customer pay page practice decline. No card was charged.', createdAt: new Date().toISOString() })
        return { alreadyPaid: false as const, paid: false as const, view: this.publicPay(data, token) }
      }
      const brands: Record<string, string> = {
        card: 'Visa',
        apple_pay: 'Apple Pay',
        google_pay: 'Google Pay',
        klarna: 'Klarna',
        affirm: 'Affirm',
        amazon_pay: 'Amazon Pay',
        link: 'Link',
      }
      const fee = feeFor(view.balance, method as PayMethod, funding)
      const settlesLater = false
      const payment: Payment = {
        id: uid('pay'),
        jobId: view.jobId,
        method: method as PayMethod,
        status: settlesLater ? 'pending' : 'succeeded',
        amount: view.balance,
        tip,
        surcharge: fee.surcharge,
        surchargePercent: fee.surchargePercent,
        reference: `TEST-LINK-${uid('x').slice(-4).toUpperCase()}`,
        brand: brands[String(method)] ?? 'Card',
        last4,
        createdAt: new Date().toISOString(),
        confirmedAt: null,
        ...actorStamp(),
      }
      data.payments.push(payment)
      if (!settlesLater) issueInvoice(data, payment)
      audit(data, 'payment', `Pay link test payment ${payment.reference} recorded for $${payment.amount.toFixed(2)}.`)
      data.activity.push({
        id: uid('act'),
        jobId: view.jobId,
        text: settlesLater
          ? 'Customer started a TEST bank payment. The invoice waits until it settles. No live charge was made.'
          : 'Customer paid on the TEST pay page. No live charge was made.',
        createdAt: new Date().toISOString(),
      })
      await queueCrm(data, {
        kind: 'payment_recorded',
        jobId: view.jobId,
        summary: settlesLater
          ? 'Test bank payment is processing on the pay link. The invoice is not final yet.'
          : `Test ${String(method).replaceAll('_', ' ')} payment recorded on the pay link. No live charge was made.`,
        customerContact: customerContactFor(job),
      })
      if (!settlesLater) await completeIfPaid(data, job, 'Paid job marked completed.')
      return { alreadyPaid: false as const, paid: !settlesLater, view: this.publicPay(data, token) }
    })
  }

  private async payLinkZelle(token: string, tipInput: unknown) {
    const tip = tipOf(tipInput)
    return this.update(async (data) => {
      const view = this.publicPay(data, token)
      const job = must(data.jobs.find((entry) => entry.id === view.jobId), 'Job not found.')
      requirePayable(job, data)
      if (view.held) throw new HttpError(409, 'A payment is already waiting. This link is paused.')
      if (view.balance <= 0) return { alreadyPaid: true as const, paid: false as const, view }
      const payment = {
        id: uid('pay'),
        jobId: view.jobId,
        method: 'zelle' as const,
        status: 'pending' as const,
        amount: view.balance,
        tip,
        surcharge: 0,
        surchargePercent: 0,
        reference: `ZELLE-${uid('x').slice(-4).toUpperCase()}`,
        brand: 'Zelle',
        last4: '',
        createdAt: new Date().toISOString(),
        confirmedAt: null,
        ...actorStamp(),
      }
      data.payments.push(payment)
      audit(data, 'payment', `Zelle ${payment.reference} marked pending from the pay link for $${payment.amount.toFixed(2)}.`)
      data.activity.push({
        id: uid('act'),
        jobId: view.jobId,
        text: 'Customer marked a Zelle from the pay link. The office still needs to check the bank. Nothing was texted.',
        createdAt: new Date().toISOString(),
      })
      await queueCrm(data, {
        kind: 'payment_recorded',
        jobId: view.jobId,
        summary: `Zelle for $${round2(view.balance + tip).toFixed(2)} is pending from the pay link. The office has not confirmed the deposit.`,
        customerContact: customerContactFor(job),
      })
      return { alreadyPaid: false as const, paid: false as const, view: this.publicPay(data, token) }
    })
  }

  private publicPay(data: StoreData, token: string) {
    const link = must(data.links.find((entry) => entry.token === token), 'This pay link is not in the sample data.')
    const job = must(data.jobs.find((entry) => entry.id === link.jobId), 'Job not found.')
    const customer = must(data.customers.find((entry) => entry.id === job.customerId), 'Customer not found.')
    const money = jobMoney(data, job)
    const zelle = { ...data.settings }
    normalizeZelleSettings(zelle)
    return {
      testMode: true as const,
      token,
      jobId: job.id,
      customerName: customer.name,
      address: `${customer.line1}, ${customer.city}`,
      services: job.lines.map((line) => ({ name: line.name, price: lineAmount(line), description: line.description ?? '' })),
      date: job.date,
      ...money,
      held: data.payments.some((payment) => payment.jobId === job.id && payment.status === 'pending'),
      pendingMethod: data.payments.find((payment) => payment.jobId === job.id && payment.status === 'pending')?.method ?? null,
      signed: signedJob(job, data),
      changeOrderPending: Boolean(pendingChangeOrder(data, job.id)),
      signatureName: job.paySignName,
      surchargePercent: effectiveSurchargePercent(money.balance, feeFor(money.balance, 'card', 'credit').surcharge),
      surchargeEnabled: surchargePlan().enabled,
      disclosureVisible: surchargePlan().disclosureVisible,
      surchargeWallets: surchargePlan().wallets,
      creditSurcharge: feeFor(money.balance, 'card', 'credit').surcharge,
      payOverTime: payOverTimeAvailable(money.balance, data.settings.payOverTimeMinimum),
      payOverTimeMinimum: data.settings.payOverTimeMinimum,
      invoiceId: [...(data.invoices ?? [])].reverse().find((entry) => entry.jobId === job.id)?.id ?? null,
      business: BRAND.name,
      legalName: BRAND.legalName,
      phone: BRAND.phone,
      email: BRAND.email,
      tagline: BRAND.tagline,
      stripe: stripePlan(),
      zelle: { name: 'CROWDER AIR SOLUTIONS LLC', tag: 'expressairsolutions', memo: jobCode(job) },
      jobCode: jobCode(job),
    }
  }

  async startCheckout(token: string, body: Record<string, unknown> | unknown, origin: string) {
    const kind = stripeKeyKind(process.env.STRIPE_SECRET_KEY)
    const publishable = publishableKeyKind(process.env.STRIPE_PUBLISHABLE_KEY)
    if (stripeKeyRefused(kind) || stripeKeyRefused(publishable)) {
      throw new HttpError(400, 'This build only accepts a Stripe test key. No charge was made.')
    }
    if (!/^https?:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin)) throw new HttpError(400, 'Could not build the return link.')
    const input = body && typeof body === 'object' ? body as Record<string, unknown> : {}
    let percent = 0
    try {
      percent = tipPercentOf(input.tipPercent)
    } catch (err) {
      throw new HttpError(400, err instanceof Error ? err.message : 'Choose a tip.')
    }
    const view = await this.payView(token)
    if (!view.signed) throw new HttpError(400, SIGN_FIRST)
    if (view.changeOrderPending) throw new HttpError(400, CHANGE_ORDER_FIRST)
    if (!stripeModeReady()) throw new HttpError(503, stripePayCopy('Stripe test mode is not connected. Use the test buttons on this page.', 'Card payment is not connected. Use Zelle on this page.'))
    if (view.held) throw new HttpError(409, 'A payment is already waiting. This link is paused.')
    if (view.balance <= 0) return { alreadyPaid: true as const, view }
    const tip = tipFromPercent(view.balance, percent)
    const tipCents = Math.round(tip * 100)
    const balanceCents = Math.round(view.balance * 100)
    const serviceLines = view.services
      .map((line) => ({ name: line.name, amountCents: Math.round(line.price * 100), description: stripeLineDescription(line.description ?? '') }))
      .filter((line) => line.amountCents > 0)
    const serviceCents = serviceLines.reduce((sum, line) => sum + line.amountCents, 0)
    const lines = serviceCents === balanceCents && serviceLines.length > 0
      ? serviceLines
      : [{ name: view.jobCode || 'Express Air Solutions', amountCents: balanceCents, description: '' }]
    if (tipCents > 0) lines.push({ name: 'Tip', amountCents: tipCents, description: '' })
    const secret = process.env.STRIPE_SECRET_KEY ?? ''
    const started = await createStripeTestCheckout({
      secret,
      token,
      jobId: view.jobId,
      jobCode: view.jobCode,
      tipCents,
      lines,
      successUrl: `${origin}/pay/${encodeURIComponent(token)}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${origin}/pay/${encodeURIComponent(token)}?checkout=cancel`,
      surchargeMayApply: surchargePlan().enabled,
    })
    if (!started.ok) {
      const message = started.reason === 'amount'
        ? started.detail === 'over_max'
          ? 'This amount is over the online card checkout limit. Pay with Zelle on this page or split the invoice. Nothing was charged.'
          : stripePayCopy('Stripe test checkout needs at least $0.50. Nothing was charged.', 'Checkout needs at least $0.50. Nothing was charged.')
        : started.reason === 'live_key' || started.reason === 'live_session'
          ? 'This build only accepts a Stripe test key. No charge was made.'
          : stripePayCopy(
            'Stripe test checkout could not start right now. Please try again. Nothing was charged.',
            'Checkout could not start right now. Please try again or pay with Zelle on this page. Nothing was charged.',
          )
      throw new HttpError(started.reason === 'amount' ? 400 : 502, message)
    }
    return { url: started.url }
  }

  async completeCheckout(token: string, sessionId: string) {
    const kind = stripeKeyKind(process.env.STRIPE_SECRET_KEY)
    if (stripeKeyRefused(kind)) throw new HttpError(400, 'This build only accepts a Stripe test key. No charge was made.')
    if (kind !== 'test' && !(kind === 'live' && livePaymentsOn())) throw new HttpError(503, stripePayCopy('Stripe test mode is not connected.', 'Card payment is not connected.'))
    const secret = process.env.STRIPE_SECRET_KEY ?? ''
    const read = await readStripeTestCheckout({ secret, sessionId, token })
    if (!read.ok) {
      if (read.reason === 'unpaid') return { paid: false as const, view: await this.payView(token) }
      const message = read.reason === 'live_key' || read.reason === 'live_session'
        ? 'A live Stripe session cannot be recorded. No charge was kept.'
        : stripePayCopy('That Stripe test checkout could not be confirmed. Nothing was recorded as paid.', 'That checkout could not be confirmed. Nothing was recorded as paid.')
      throw new HttpError(400, message)
    }
    const reference = read.paymentIntentId || sessionId
    return this.recordStripePayment(token, reference, read.amountCents, read, read.status === 'paid' ? 'succeeded' : 'pending')
  }

  async quoteStripeIntent(token: string, confirmationTokenId: string, tipInput: unknown) {
    this.requireStripeTest()
    const view = await this.payView(token)
    if (!view.signed) throw new HttpError(400, SIGN_FIRST)
    if (view.changeOrderPending) throw new HttpError(400, CHANGE_ORDER_FIRST)
    if (view.held) throw new HttpError(409, 'A payment is already waiting. This link is paused.')
    if (view.balance <= 0) return { alreadyPaid: true as const, view }
    const tip = tipOf(tipInput)
    const secret = process.env.STRIPE_SECRET_KEY ?? ''
    const read = await readStripeConfirmationToken({ secret, confirmationTokenId })
    if (!read.ok) throw new HttpError(read.reason === 'live_key' || read.reason === 'live_session' ? 400 : 502, stripePayCopy('That Stripe test payment method could not be checked. Nothing was charged.', 'That payment method could not be checked. Nothing was charged.'))
    if (isDroppedPayMethod(read.method)) throw new HttpError(400, 'That payment method is not offered.')
    const fee = feeFor(view.balance, read.method, read.funding, read.country)
    const amountCents = Math.round(round2(view.balance + fee.surcharge + tip) * 100)
    const started = await createStripeTestIntent({
      secret,
      token,
      jobId: view.jobId,
      jobCode: view.jobCode,
      amountCents,
      surchargeCents: Math.round(fee.surcharge * 100),
      tipCents: Math.round(tip * 100),
      balanceCents: Math.round(view.balance * 100),
      surchargeMayApply: surchargePlan().enabled,
    })
    if (!started.ok) throw new HttpError(502, stripePayCopy('Stripe test payment did not start. Nothing was charged.', 'Payment did not start. Nothing was charged.'))
    const surcharge = round2(started.surchargeCents / 100)
    return {
      paymentIntentId: started.id,
      clientSecret: started.clientSecret,
      publishableKey: stripePlan().publishableKey,
      funding: read.funding,
      method: read.method,
      country: read.country,
      disclosureVisible: surchargePlan().disclosureVisible,
      surcharge,
      surchargePercent: effectiveSurchargePercent(view.balance, surcharge),
      tip,
      balance: view.balance,
      total: round2(started.amountCents / 100),
    }
  }

  async confirmStripeIntent(token: string, input: { paymentIntentId?: string; confirmationTokenId?: string }, origin: string) {
    this.requireStripeTest()
    if (!/^https?:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin)) throw new HttpError(400, 'Could not build the return link.')
    const paymentIntentId = String(input.paymentIntentId ?? '')
    const confirmationTokenId = String(input.confirmationTokenId ?? '')
    const secret = process.env.STRIPE_SECRET_KEY ?? ''
    const view = await this.payView(token)
    if (!view.signed) throw new HttpError(400, SIGN_FIRST)
    const quoted = await readStripeTestIntent({ secret, paymentIntentId })
    if (!quoted.ok || quoted.payToken !== token) throw new HttpError(400, stripePayCopy('That Stripe test payment could not be confirmed. Nothing was recorded as paid.', 'That payment could not be confirmed. Nothing was recorded as paid.'))
    const read = await readStripeConfirmationToken({ secret, confirmationTokenId })
    if (!read.ok) throw new HttpError(400, stripePayCopy('That Stripe test payment method could not be checked. Nothing was charged.', 'That payment method could not be checked. Nothing was charged.'))
    if (isDroppedPayMethod(read.method)) throw new HttpError(400, 'That payment method is not offered.')
    const fee = feeFor(view.balance, read.method, read.funding, read.country)
    const allowedCents = Math.round(fee.surcharge * 100)
    const expected = Math.round(view.balance * 100) + quoted.surchargeCents + quoted.tipCents
    if (quoted.surchargeCents < 0 || quoted.surchargeCents > allowedCents || quoted.amountCents !== expected) {
      throw new HttpError(409, 'The fee changed after the card was checked. Review the total before paying.')
    }
    if (read.funding !== 'credit' && quoted.surchargeCents > 0) {
      throw new HttpError(409, 'The fee changed after the card was checked. Review the total before paying.')
    }
    const confirmed = await confirmStripeTestIntent({
      secret,
      paymentIntentId,
      confirmationTokenId,
      returnUrl: `${origin}/pay/${encodeURIComponent(token)}?intent=${encodeURIComponent(paymentIntentId)}`,
      amountCents: quoted.amountCents,
      surchargeCents: quoted.surchargeCents,
      surchargeMayApply: surchargePlan().enabled,
    })
    if (!confirmed.ok) throw new HttpError(502, stripePayCopy('Stripe test payment did not confirm. Nothing was recorded as paid.', 'Payment did not confirm. Nothing was recorded as paid.'))
    return this.settleIntent(token, confirmed, read)
  }

  async finishStripeIntent(token: string, paymentIntentId: string) {
    this.requireStripeTest()
    const secret = process.env.STRIPE_SECRET_KEY ?? ''
    const intent = await readStripeTestIntent({ secret, paymentIntentId })
    if (!intent.ok || intent.payToken !== token) throw new HttpError(400, stripePayCopy('That Stripe test payment could not be confirmed. Nothing was recorded as paid.', 'That payment could not be confirmed. Nothing was recorded as paid.'))
    const view = await this.payView(token)
    if (!view.signed) throw new HttpError(400, SIGN_FIRST)
    let method: MethodRead = { method: 'card', funding: 'unknown', last4: '', brand: 'Card', country: '' }
    return this.settleIntent(token, intent, method)
  }

  async recordStripeWebhook(event: unknown) {
    const body = event as {
      type?: string
      livemode?: boolean
      data?: {
        object?: {
          id?: string
          livemode?: boolean
          payment_status?: string
          amount_total?: number
          amount?: number
          status?: string
          client_reference_id?: string
          payment_intent?: string | { id?: string }
          payment_method?: string | { id?: string }
          metadata?: Record<string, string> & { payToken?: string; surchargeCents?: string; tipCents?: string }
          amount_received?: number
          created?: number
          description?: string | null
          payment_method_details?: { type?: string; card_present?: { brand?: string; last4?: string; funding?: string }; interac_present?: { brand?: string; last4?: string; funding?: string } }
          charges?: { data?: { payment_method_details?: { type?: string } }[] }
        }
      }
    }
    const liveEvent = body.livemode === true || body.data?.object?.livemode === true
    if (liveEvent && !liveStripeReady()) {
      return { ignored: true as const, reason: 'live' }
    }
    if (!liveEvent && liveStripeReady()) {
      return { ignored: true as const, reason: 'test' }
    }
    const object = body.data?.object
    if (body.type === 'charge.refunded') {
      const charge = object as { id?: string; payment_intent?: string | { id?: string }; amount_refunded?: number } | undefined
      const chargeId = charge?.id ?? ''
      const intentId = typeof charge?.payment_intent === 'string' ? charge.payment_intent : charge?.payment_intent?.id ?? ''
      const refundedCents = charge?.amount_refunded
      if ((!chargeId && !intentId) || typeof refundedCents !== 'number' || !Number.isInteger(refundedCents) || refundedCents <= 0) {
        return { ignored: true as const, reason: 'no_refund_amount' }
      }
      const totalRefunded = round2(refundedCents / 100)
      return this.update((data) => {
        const payment = data.payments.find((entry) => entry.status === 'succeeded' && (
          (intentId && entry.reference === intentId) || (chargeId && entry.reference === chargeId)
        ))
        if (!payment) return { ignored: true as const, reason: 'payment_not_found' }
        const already = payment.refundedAmount ?? 0
        const originalTotal = round2(payment.amount + payment.surcharge + payment.tip)
        const targetRefunded = round2(Math.min(originalTotal, totalRefunded))
        if (targetRefunded <= already + 0.001) return { ignored: true as const, reason: 'duplicate' }
        const delta = round2(targetRefunded - already)
        const remainingSurcharge = round2(payment.surcharge - (payment.surchargeRefunded ?? 0))
        const surchargePart = Math.min(remainingSurcharge, proportionalSurchargeRefund(payment.surcharge, originalTotal, delta))
        payment.refundedAmount = targetRefunded
        payment.surchargeRefunded = round2((payment.surchargeRefunded ?? 0) + surchargePart)
        const invoice = (data.invoices ?? []).find((row) => row.paymentId === payment.id)
        if (invoice) {
          invoice.surcharge = round2(Math.max(0, payment.surcharge - (payment.surchargeRefunded ?? 0)))
          invoice.total = round2(Math.max(0, originalTotal - payment.refundedAmount))
        }
        audit(data, 'payment', `Stripe webhook refund ${delta.toFixed(2)} on ${payment.reference} (total refunded ${targetRefunded.toFixed(2)}).`)
        return { refunded: true as const, paymentId: payment.id, refundedAmount: payment.refundedAmount }
      })
    }
        if (body.type === 'payment_intent.succeeded' || body.type === 'charge.succeeded') {
      const inPerson = this.inPersonEvent(body.type, object)
      if (inPerson) return this.recordInPersonPayment(inPerson)
    }
    if (body.type === 'payment_intent.processing' || body.type === 'payment_intent.succeeded' || body.type === 'payment_intent.payment_failed') {
      const token = object?.metadata?.payToken ?? ''
      const intentId = object?.id ?? ''
      const amountCents = object?.amount
      if (!token) return { ignored: true as const, reason: 'no_pay_link' }
      if (!intentId.startsWith('pi_') || typeof amountCents !== 'number' || !Number.isInteger(amountCents)) {
        throw new HttpError(400, stripePayCopy('That Stripe test payment could not be confirmed. Nothing was recorded as paid.', 'That payment could not be confirmed. Nothing was recorded as paid.'))
      }
      const method = await this.webhookMethod(object?.payment_method)
      const surchargeCents = Number(object?.metadata?.surchargeCents ?? '')
      const quotedSurcharge = Number.isInteger(surchargeCents) && surchargeCents >= 0 ? surchargeCents : undefined
      if (body.type === 'payment_intent.processing') return this.recordStripePayment(token, intentId, amountCents, method, 'pending', quotedSurcharge)
      if (body.type === 'payment_intent.payment_failed') return this.recordStripePayment(token, intentId, amountCents, method, 'failed', quotedSurcharge)
      return this.recordStripePayment(token, intentId, amountCents, method, 'succeeded', quotedSurcharge)
    }
    if (body.type !== 'checkout.session.completed' && body.type !== 'checkout.session.async_payment_succeeded' && body.type !== 'checkout.session.async_payment_failed') {
      return { ignored: true as const }
    }
    const session = object
    const token = session?.metadata?.payToken || session?.client_reference_id || ''
    const sessionId = session?.id ?? ''
    const intentId = typeof session?.payment_intent === 'string' ? session.payment_intent : session?.payment_intent?.id ?? ''
    const reference = intentId.startsWith('pi_') ? intentId : sessionId
    const amountCents = session?.amount_total
    const sessionOk = sessionId.startsWith('cs_test_') || (liveStripeReady() && sessionId.startsWith('cs_live_'))
    if (!token || !sessionOk || typeof amountCents !== 'number' || !Number.isInteger(amountCents)) {
      throw new HttpError(400, stripePayCopy('That Stripe test checkout could not be confirmed. Nothing was recorded as paid.', 'That checkout could not be confirmed. Nothing was recorded as paid.'))
    }
    const view = await this.payView(token)
    const tipCents = Number(session?.metadata?.tipCents ?? '0')
    if (!Number.isInteger(tipCents) || tipCents < 0) {
      throw new HttpError(400, stripePayCopy('That Stripe test checkout could not be confirmed. Nothing was recorded as paid.', 'That checkout could not be confirmed. Nothing was recorded as paid.'))
    }
    if (body.type !== 'checkout.session.async_payment_failed' && view.balance > 0) {
      const allowedTips = [0, 10, 15, 20].map((percent) => Math.round(tipFromPercent(view.balance, percent) * 100))
      const balanceCents = Math.round(view.balance * 100)
      if (!allowedTips.includes(tipCents) || amountCents !== balanceCents + tipCents) {
        throw new HttpError(400, 'That checkout amount does not match this job.')
      }
    }
    let method: MethodRead | { method: PayKind; funding: CardFunding | 'non_card'; last4: string; brand: string; country?: string } = { method: 'card', funding: 'unknown', last4: '', brand: 'Card', country: '' }
    if (stripeModeReady() && sessionId) {
      const read = await readStripeTestCheckout({ secret: process.env.STRIPE_SECRET_KEY ?? '', sessionId, token })
      if (read.ok) method = read
    }
    if (body.type === 'checkout.session.async_payment_failed') {
      return this.recordStripePayment(token, reference, amountCents, method, 'failed')
    }
    if (body.type === 'checkout.session.completed' && session?.payment_status !== 'paid') {
      return this.recordStripePayment(token, reference, amountCents, method, 'pending')
    }
    return this.recordStripePayment(token, reference, amountCents, method, 'succeeded')
  }

  private inPersonEvent(type: string, object: {
    id?: string
    amount?: number
    amount_received?: number
    created?: number
    description?: string | null
    metadata?: Record<string, string> | { payToken?: string }
    payment_intent?: string | { id?: string }
    payment_method_details?: { type?: string; card_present?: { brand?: string; last4?: string; funding?: string }; interac_present?: { brand?: string; last4?: string; funding?: string } }
    charges?: { data?: { payment_method_details?: { type?: string } }[] }
  } | undefined) {
    if (!object) return null
    const metadata = object.metadata ?? {}
    if (metadata.payToken) return null
    const details = object.payment_method_details
    const present = details?.type === 'card_present' || details?.type === 'interac_present'
      || object.charges?.data?.some((charge) => charge.payment_method_details?.type === 'card_present' || charge.payment_method_details?.type === 'interac_present')
    const checkoutSession = 'checkout_session' in object || 'session' in object
    const noted = Boolean(readTapReference(`${object.description ?? ''} ${Object.values(metadata).join(' ')}`))
    if (!present && checkoutSession) return null
    if (!present && type === 'charge.succeeded') {
      const online = Boolean(details?.type && details.type !== 'card_present' && details.type !== 'interac_present')
      if (online && !noted) return null
    }
    const intentId = type === 'payment_intent.succeeded'
      ? object.id ?? ''
      : typeof object.payment_intent === 'string' ? object.payment_intent : object.payment_intent?.id ?? ''
    const chargeId = type === 'charge.succeeded' ? object.id ?? '' : ''
    const paymentId = intentId.startsWith('pi_') ? intentId : chargeId
    const amountCents = typeof object.amount_received === 'number' ? object.amount_received : object.amount
    if (!paymentId || typeof amountCents !== 'number' || !Number.isInteger(amountCents)) return null
    const card = details?.card_present ?? details?.interac_present
    const created = typeof object.created === 'number' ? new Date(object.created * 1000) : new Date()
    return {
      paymentId,
      chargeId,
      amount: round2(amountCents / 100),
      description: object.description ?? '',
      metadata,
      funding: card?.funding ?? '',
      last4: card?.last4 && /^\d{4}$/.test(card.last4) ? card.last4 : '',
      brand: card?.brand?.slice(0, 20) || 'Card',
      day: nyDateISO(created),
      createdAt: created.toISOString(),
    }
  }

  private async recordInPersonPayment(input: {
    paymentId: string
    chargeId: string
    amount: number
    description: string
    metadata: Record<string, string>
    funding: string
    last4: string
    brand: string
    day: string
    createdAt: string
  }) {
    return this.update(async (data) => {
      if (!Array.isArray(data.processedStripeIds)) data.processedStripeIds = []
      if (!Array.isArray(data.unmatchedPayments)) data.unmatchedPayments = []
      const ids = [input.paymentId, input.chargeId].filter(Boolean)
      if (ids.some((id) => data.processedStripeIds.includes(id) || data.payments.some((payment) => payment.reference === id) || data.unmatchedPayments.some((row) => row.stripePaymentId === id || row.chargeId === id))) {
        return { ignored: true as const, reason: 'duplicate' }
      }
      const haystack = `${input.description} ${Object.values(input.metadata).join(' ')}`
      const metaJob = text(input.metadata.job_id, 40)
      const metaRef = text(input.metadata.eas_ref, 40)
      const reference = (metaRef ? readTapReference(metaRef) : null) ?? readTapReference(haystack) ?? ''
      let jobId: string | null = null
      let reason = ''
      if (metaJob) {
        const job = data.jobs.find((entry) => entry.id === metaJob)
        if (!job) reason = `Metadata job ${metaJob} did not match a job.`
        else if (jobMoney(data, job).balance <= 0) reason = `Reference ${jobCode(job)} is already paid.`
        else if (input.amount + 0.001 < jobMoney(data, job).balance) reason = `Reference ${jobCode(job)} was found, but the amount is less than the balance.`
        else jobId = job.id
      } else if (reference) {
        jobId = jobIdForTapReference(data.jobs, reference)
        const job = jobId ? data.jobs.find((entry) => entry.id === jobId) : undefined
        if (!job) {
          jobId = null
          reason = `Reference ${tapReference(reference)} did not match a job.`
        } else if (jobMoney(data, job).balance <= 0) {
          jobId = null
          reason = `Reference ${jobCode(job)} is already paid.`
        } else if (input.amount + 0.001 < jobMoney(data, job).balance) {
          jobId = null
          reason = `Reference ${jobCode(job)} was found, but the amount is less than the balance.`
        }
      } else {
        const paidAt = Date.parse(input.createdAt)
        const windowMs = 30 * 60 * 1000
        const recentAttempts = (data.tapAttempts ?? []).filter((attempt) => {
          if (attempt.usedAt) return false
          const started = Date.parse(attempt.createdAt)
          return Number.isFinite(started) && Number.isFinite(paidAt) && Math.abs(paidAt - started) <= windowMs
            && attempt.amountCents === Math.round(input.amount * 100)
        })
        const attemptJobs = [...new Set(recentAttempts.map((attempt) => attempt.jobId))]
          .map((id) => data.jobs.find((job) => job.id === id))
          .filter((job): job is Job => Boolean(job && job.techId && jobMoney(data, job).balance > 0))
        const candidates = attemptJobs.length > 0 ? attemptJobs : data.jobs.filter((job) => {
          if (!job.techId || job.paymentUnknown || jobMoney(data, job).balance <= 0) return false
          const touched = Date.parse(job.updatedAt)
          if (!Number.isFinite(touched) || !Number.isFinite(paidAt) || Math.abs(paidAt - touched) > windowMs) return false
          return tapAmountMatches(jobMoney(data, job).balance, input.amount, surchargePlan())
        })
        if (candidates.length === 1) jobId = candidates[0].id
        else reason = candidates.length === 0
          ? 'No job code, and the amount did not match one open job for that tech within 30 minutes.'
          : 'No job code, and more than one open job matched that amount.'
      }
      for (const id of ids) data.processedStripeIds.push(id)
      if (jobId) {
        const matchedJob = data.jobs.find((entry) => entry.id === jobId)
        if (matchedJob && !signedJob(matchedJob, data)) {
          jobId = null
          reason = SIGN_FIRST
        }
      }
      if (!jobId) {
        const row: UnmatchedPayment = {
          id: uid('unmatched'),
          stripePaymentId: input.paymentId,
          chargeId: input.chargeId,
          amount: input.amount,
          description: input.description,
          reference,
          funding: input.funding,
          last4: input.last4,
          brand: input.brand,
          createdAt: new Date().toISOString(),
          reason: reason || 'Could not match this Tap to Pay payment.',
        }
        data.unmatchedPayments.push(row)
        audit(data, 'payment', `Unmatched Tap to Pay ${row.stripePaymentId} for $${row.amount.toFixed(2)}. ${row.reason}`)
        return { matched: false as const, unmatchedId: row.id }
      }
      const attempt = [...(data.tapAttempts ?? [])].reverse().find((row) => row.jobId === jobId && !row.usedAt && row.amountCents === Math.round(input.amount * 100))
      const payment = await this.attachTapPayment(data, jobId, {
        ...input,
        feeCents: centsOrUndef(input.metadata.fee_cents) ?? attempt?.feeCents,
        tipCents: centsOrUndef(input.metadata.tip_cents) ?? attempt?.tipCents,
        chargeId: input.chargeId,
      })
      if (attempt) {
        attempt.usedAt = new Date().toISOString()
        attempt.paymentRef = payment.reference
      }
      return { matched: true as const, jobId, paymentId: payment.id }
    }).then((saved) => this.sendQueuedTapReceipts(saved))
  }

  private async refundTapSurcharge(data: StoreData, payment: Payment, funding: string, chargeId: string) {
    const amount = round2(payment.surcharge - (payment.surchargeRefunded ?? 0))
    if (amount <= 0) return
    if (!Array.isArray(data.surchargeRefunds)) data.surchargeRefunds = []
    const refund = await refundStripeAmount({
      secret: process.env.STRIPE_SECRET_KEY ?? '',
      paymentIntentId: payment.reference.startsWith('pi_') ? payment.reference : '',
      chargeId,
      amountCents: Math.round(amount * 100),
    })
    const status = refund.ok ? 'refunded' as const : 'needed' as const
    if (refund.ok) {
      payment.surchargeRefunded = round2((payment.surchargeRefunded ?? 0) + amount)
      payment.surcharge = round2(Math.max(0, payment.surcharge - amount))
      payment.surchargePercent = payment.surcharge > 0 ? payment.surchargePercent : 0
      const invoice = (data.invoices ?? []).find((row) => row.paymentId === payment.id)
      if (invoice) {
        invoice.surcharge = round2(Math.max(0, invoice.surcharge - amount))
        invoice.surchargePercent = invoice.surcharge > 0 ? invoice.surchargePercent : 0
        invoice.total = round2(invoice.balance + invoice.surcharge + invoice.tip)
      }
    }
    data.surchargeRefunds.push({
      id: uid('sref'),
      paymentId: payment.id,
      jobId: payment.jobId,
      stripePaymentId: payment.reference,
      amount,
      funding,
      status,
      reason: refund.ok
        ? `Credit surcharge refunded because Stripe shows ${funding} funding.`
        : `Credit surcharge needs a refund because Stripe shows ${funding} funding, and the automatic refund did not finish.`,
      createdAt: new Date().toISOString(),
    })
    audit(data, 'payment', refund.ok
      ? `Tap to Pay surcharge $${amount.toFixed(2)} refunded on ${payment.jobId}. Stripe shows ${funding} funding.`
      : `Tap to Pay surcharge refund needed for ${payment.jobId}. Credit fee $${amount.toFixed(2)} was charged, but Stripe shows ${funding} funding.`)
  }

  async refundPayment(paymentId: string, amountInput: unknown) {
    officeOnly()
    const refundAmount = amountOf(amountInput, 'Refund')
    const preview = await this.read((data) => {
      const payment = must(data.payments.find((entry) => entry.id === paymentId), 'Payment not found.')
      return { reference: payment.reference, status: payment.status }
    })
    if (preview.status !== 'succeeded') throw new HttpError(400, 'Only a succeeded payment can be refunded.')
    let stripeRefundId = ''
    if (/^(pi|ch)_[A-Za-z0-9_]+$/.test(preview.reference)) {
      const refunded = await refundStripeAmount({
        secret: process.env.STRIPE_SECRET_KEY ?? '',
        paymentIntentId: preview.reference.startsWith('pi_') ? preview.reference : '',
        chargeId: preview.reference.startsWith('ch_') ? preview.reference : '',
        amountCents: Math.round(refundAmount * 100),
      })
      if (!refunded.ok) throw new HttpError(502, 'Stripe did not refund that payment.')
      stripeRefundId = refunded.id
    }
    return this.update((data) => {
      const payment = must(data.payments.find((entry) => entry.id === paymentId), 'Payment not found.')
      const originalTotal = round2(payment.amount + payment.surcharge + payment.tip)
      const already = payment.refundedAmount ?? 0
      if (refundAmount - (originalTotal - already) > 0.001) throw new HttpError(400, 'That refund is more than the payment.')
      const remainingSurcharge = round2(payment.surcharge - (payment.surchargeRefunded ?? 0))
      const surchargePart = Math.min(remainingSurcharge, proportionalSurchargeRefund(payment.surcharge, originalTotal, refundAmount))
      payment.refundedAmount = round2(already + refundAmount)
      payment.surchargeRefunded = round2((payment.surchargeRefunded ?? 0) + surchargePart)
      const invoice = (data.invoices ?? []).find((row) => row.paymentId === payment.id)
      if (invoice) {
        invoice.surcharge = round2(Math.max(0, payment.surcharge - (payment.surchargeRefunded ?? 0)))
        invoice.total = round2(Math.max(0, originalTotal - payment.refundedAmount))
      }
      if (surchargePart > 0) {
        if (!Array.isArray(data.surchargeRefunds)) data.surchargeRefunds = []
        data.surchargeRefunds.push({
          id: uid('sref'),
          paymentId: payment.id,
          jobId: payment.jobId,
          stripePaymentId: payment.reference,
          amount: surchargePart,
          funding: 'refund',
          status: 'refunded',
          reason: `Surcharge refunded in proportion to a $${refundAmount.toFixed(2)} sale refund.`,
          createdAt: new Date().toISOString(),
        })
      }
      audit(data, 'payment', `Refund $${refundAmount.toFixed(2)} on ${payment.reference}${stripeRefundId ? ` (${stripeRefundId})` : ''}. Surcharge refunded $${surchargePart.toFixed(2)}.`)
      return { payment: clone(payment), surchargeRefund: surchargePart }
    })
  }

  private async attachTapPayment(data: StoreData, jobId: string, input: { paymentId: string; amount: number; funding: string; last4: string; brand: string; feeCents?: number; tipCents?: number; chargeId?: string }) {
    const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
    requirePayable(job, data)
    const balance = jobMoney(data, job).balance
    if (balance <= 0) throw new HttpError(400, 'That job is already paid.')
    if (input.amount + 0.001 < balance) throw new HttpError(400, 'That Tap to Pay amount is less than the balance.')
    const split = tapChargeSplit(balance, input.amount, input.feeCents, input.tipCents, surchargePlan())
    const funding = fundingOf(input.funding)
    const debitLike = funding === 'debit' || funding === 'prepaid'
    const feeRefund = split.surcharge > 0 && funding !== 'credit'
    const surcharge = debitLike && !feeRefund ? 0 : split.surcharge
    const payment: Payment = {
      id: uid('pay'),
      jobId,
      method: 'tap_to_pay',
      status: 'succeeded',
      amount: split.amount,
      tip: surcharge > 0 || feeRefund ? split.tip : round2(split.tip + split.surcharge),
      surcharge: feeRefund ? split.surcharge : surcharge,
      surchargePercent: effectiveSurchargePercent(balance, feeRefund ? split.surcharge : surcharge),
      reference: input.paymentId,
      brand: input.brand || 'Card',
      last4: input.last4,
      createdAt: new Date().toISOString(),
      confirmedAt: null,
      ...actorStamp(),
    }
    if (payment.amount - balance > 0.001) throw new HttpError(400, 'That Tap to Pay amount is higher than the balance.')
    data.payments.push(payment)
    issueInvoice(data, payment)
    audit(data, 'payment', `Tap to Pay ${payment.reference} matched to ${job.id} for $${payment.amount.toFixed(2)}.`)
    if (feeRefund) {
      await this.refundTapSurcharge(data, payment, funding, input.chargeId ?? '')
    }
    data.activity.push({
      id: uid('act'),
      jobId,
      text: `Tap to Pay from the Stripe app matched ${payment.reference}. No customer message was sent.`,
      createdAt: new Date().toISOString(),
    })
    await queueCrm(data, {
      kind: 'payment_recorded',
      jobId,
      summary: `Tap to Pay ${payment.reference} matched to the job. No customer message was sent.`,
      customerContact: customerContactFor(job),
    })
    await completeIfPaid(data, job, 'Paid job marked completed.')
    if (!payment.receiptQueuedAt) {
      payment.receiptQueuedAt = new Date().toISOString()
      this.tapReceiptQueue.push(payment.id)
    }
    return payment
  }

  tapPayStatus(jobId: string) {
    return this.read((data) => {
      ownJob(data, jobId)
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      const balance = jobMoney(data, job).balance
      return {
        jobId: job.id,
        paid: balance <= 0,
        balance,
        status: balance <= 0 ? 'paid' as const : 'waiting' as const,
      }
    })
  }

  prepareStripeTap(jobId: string, input: { tip?: unknown; cardChoice?: unknown }) {
    const tip = tipOf(input.tip)
    const cardChoice = tapChoice(input.cardChoice ?? 'unknown')
    return this.update((data) => {
      ownJob(data, jobId)
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      requirePayable(job, data)
      const balance = jobMoney(data, job).balance
      if (balance <= 0) throw new HttpError(400, 'That job is already paid.')
      const totals = tapLaunchTotals(balance, tip, cardChoice, surchargePlan())
      if (!Array.isArray(data.tapAttempts)) data.tapAttempts = []
      data.tapAttempts.push({
        nonce: randomBytes(16).toString('hex'),
        jobId: job.id,
        amountCents: totals.amountCents,
        feeCents: totals.feeCents,
        tipCents: totals.tipCents,
        cardChoice,
        createdAt: new Date().toISOString(),
        usedAt: null,
        paymentRef: null,
      })
      job.updatedAt = new Date().toISOString()
      return {
        amountCents: totals.amountCents,
        feeCents: totals.feeCents,
        tipCents: totals.tipCents,
        reference: jobCode(job),
        total: totals.total,
      }
    })
  }

  async startTapLaunch(jobId: string, input: { tip?: unknown; cardChoice?: unknown }, baseUrl: string) {
    const tip = tipOf(input.tip)
    const cardChoice = tapChoice(input.cardChoice ?? 'unknown')
    return this.update((data) => {
      ownJob(data, jobId)
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      requirePayable(job, data)
      const balance = jobMoney(data, job).balance
      if (balance <= 0) throw new HttpError(400, 'That job is already paid.')
      const totals = tapLaunchTotals(balance, tip, cardChoice, surchargePlan())
      if (totals.amountCents <= 0) throw new HttpError(400, 'Tap to Pay amount needs to be more than zero.')
      const tech = data.techs.find((entry) => entry.id === job.techId)
      const service = job.lines.map((line) => line.name).filter(Boolean).join(', ') || 'Service'
      const nonce = randomBytes(16).toString('hex')
      const callback = tapCallbackUrl(baseUrl, job.id, nonce)
      const metadata = {
        job_id: job.id,
        eas_ref: jobCode(job),
        tech: tech?.name || job.techId || 'unassigned',
        fee_cents: String(totals.feeCents),
        tip_cents: String(totals.tipCents),
        card_choice: cardChoice,
      }
      const url = buildPaymentForStripeLink({
        amountCents: totals.amountCents,
        description: tapLaunchDescription(service, job.id, job.jobNumber),
        metadata,
        callback,
      })
      if (!Array.isArray(data.tapAttempts)) data.tapAttempts = []
      data.tapAttempts.push({
        nonce,
        jobId: job.id,
        amountCents: totals.amountCents,
        feeCents: totals.feeCents,
        tipCents: totals.tipCents,
        cardChoice,
        createdAt: new Date().toISOString(),
        usedAt: null,
        paymentRef: null,
      })
      return {
        url,
        callback,
        nonce,
        amountCents: totals.amountCents,
        feeCents: totals.feeCents,
        tipCents: totals.tipCents,
        total: totals.total,
        fee: totals.fee,
        tip: totals.tip,
        cardChoice,
        description: tapLaunchDescription(service, job.id, job.jobNumber),
        metadata,
      }
    })
  }

  async finishTapReturn(input: Record<string, unknown>) {
    const jobId = text(input.job, 40)
    const nonce = text(input.nonce, 80)
    if (!jobId || !nonce) throw new HttpError(400, 'That Tap to Pay return is missing the job or the one-time code.')
    const status = tapReturnStatus(input)
    if (status === 'cancelled' || status === 'error') {
      return this.update((data) => {
        const attempt = findTapAttempt(data, jobId, nonce)
        if (!attempt.usedAt) attempt.usedAt = new Date().toISOString()
        const message = status === 'cancelled'
          ? 'Tap to Pay was cancelled. Nothing was marked paid.'
          : tapErrorMessage(input)
        return { status, jobId, paid: false as const, message }
      })
    }
    if (status !== 'success') throw new HttpError(400, 'That Tap to Pay return did not include a result.')

    const preview = await this.read((data) => {
      const attempt = findTapAttempt(data, jobId, nonce)
      return { amountCents: attempt.amountCents, feeCents: attempt.feeCents, tipCents: attempt.tipCents, usedAt: attempt.usedAt, paymentRef: attempt.paymentRef }
    })
    if (preview.usedAt && preview.paymentRef) {
      return this.read((data) => tapSuccessPayload(data, jobId, preview.paymentRef ?? '', true))
    }

    const ids = tapIdsFromCallback({
      stripeChargeId: text(input.stripe_charge_id, 80),
      chargeId: text(input.charge_id, 80) || text(input.chargeId, 80),
      paymentIntentId: text(input.payment_intent_id, 80),
    })
    if (!ids) throw new HttpError(400, 'Stripe did not confirm that Tap to Pay charge. The job was not marked paid.')
    const verified = await readStripeTapPayment({
      secret: process.env.STRIPE_SECRET_KEY ?? '',
      chargeId: ids.chargeId,
      paymentIntentId: ids.paymentIntentId,
    })
    if (!verified.ok) {
      const message = verified.reason === 'not_configured'
        ? 'Stripe test mode is not connected. The job was not marked paid.'
        : verified.reason === 'live_key' || verified.reason === 'live_session'
          ? 'This build only accepts a Stripe test charge. The job was not marked paid.'
          : 'Stripe did not confirm that Tap to Pay charge. The job was not marked paid.'
      throw new HttpError(verified.reason === 'not_configured' ? 503 : 400, message)
    }
    if (verified.currency !== 'usd') throw new HttpError(400, 'That Stripe charge is not in US dollars. The job was not marked paid.')
    if (verified.amountCents !== preview.amountCents) throw new HttpError(400, 'The Stripe amount does not match this Tap to Pay. The job was not marked paid.')
    if (verified.metadata.job_id !== jobId) throw new HttpError(400, 'The Stripe charge is not for this job. The job was not marked paid.')

    return this.update(async (data) => {
      const attempt = findTapAttempt(data, jobId, nonce)
      if (!Array.isArray(data.processedStripeIds)) data.processedStripeIds = []
      const seen = [verified.paymentId, verified.chargeId, verified.paymentIntentId].filter(Boolean)
      const existing = data.payments.find((payment) => seen.includes(payment.reference) || seen.some((id) => data.processedStripeIds.includes(id) && payment.jobId === jobId && payment.method === 'tap_to_pay'))
      if (existing || seen.some((id) => data.processedStripeIds.includes(id) || data.payments.some((payment) => payment.reference === id))) {
        attempt.usedAt = attempt.usedAt ?? new Date().toISOString()
        attempt.paymentRef = existing?.reference ?? verified.paymentId
        for (const id of seen) if (!data.processedStripeIds.includes(id)) data.processedStripeIds.push(id)
        return tapSuccessPayload(data, jobId, attempt.paymentRef, true)
      }
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      if (jobMoney(data, job).balance <= 0) {
        attempt.usedAt = attempt.usedAt ?? new Date().toISOString()
        return tapSuccessPayload(data, jobId, verified.paymentId, true)
      }
      const payment = await this.attachTapPayment(data, jobId, {
        paymentId: verified.paymentId,
        amount: round2(verified.amountCents / 100),
        funding: verified.funding,
        last4: verified.last4,
        brand: verified.brand,
        feeCents: attempt.feeCents,
        tipCents: attempt.tipCents,
        chargeId: verified.chargeId,
      })
      for (const id of seen) if (!data.processedStripeIds.includes(id)) data.processedStripeIds.push(id)
      attempt.usedAt = new Date().toISOString()
      attempt.paymentRef = payment.reference
      return tapSuccessPayload(data, jobId, payment.reference, false)
    }).then((saved) => this.sendQueuedTapReceipts(saved))
  }

  /**
   * A Chase "You received money with Zelle" alert forwarded by the Gmail routine.
   * Confirms exactly one matching job through the same path as the office Zelle confirmation,
   * otherwise records an Unmatched Zelle item for the office. Ignored senders are recorded only.
   */
  async processZelleAlert(input: ZelleAlertInput): Promise<{ result: ZelleAlertResult; confirmed: { jobId: string; amount: number } | null }> {
    const senderName = text(input.senderName, 120)
    const transactionNumber = text(input.transactionNumber, 60).replace(/\s+/g, '')
    const memo = text(input.memo, 240)
    const sentDate = text(input.sentDate, 60)
    const gmailMessageId = text(input.gmailMessageId, 80)
    const amount = parseZelleAmount(input.amount)
    if (!transactionNumber) throw new HttpError(400, 'The Zelle alert needs a transaction number.')
    if (amount == null) throw new HttpError(400, 'The Zelle alert needs an amount.')
    const ignoreList = zelleIgnoreSenders()
    let confirmed: { jobId: string; amount: number } | null = null
    const result = await this.update(async (data): Promise<ZelleAlertResult> => {
      if (!Array.isArray(data.zelleAlerts)) data.zelleAlerts = []
      if (!Array.isArray(data.unmatchedZelle)) data.unmatchedZelle = []
      const seen = data.zelleAlerts.find((row) => row.transactionNumber === transactionNumber)
      if (seen) {
        return { outcome: 'duplicate', transactionNumber, jobId: seen.jobId, unmatchedId: seen.unmatchedId, previousOutcome: seen.outcome }
      }
      const record: ZelleAlertRecord = {
        transactionNumber,
        gmailMessageId,
        senderName,
        amount,
        sentDate,
        memo,
        outcome: 'unmatched',
        jobId: null,
        unmatchedId: null,
        receivedAt: new Date().toISOString(),
      }
      data.zelleAlerts.push(record)
      if (isIgnoredZelleSender(senderName, ignoreList)) {
        record.outcome = 'ignored'
        audit(data, 'payment', `Zelle alert #${transactionNumber} from ${senderName} for $${amount.toFixed(2)} is on the ignore list. Recorded only.`)
        return { outcome: 'ignored', transactionNumber }
      }
      const alreadyUsed = data.payments.some((payment) => payment.zelleTransactionNumber === transactionNumber)
      const openJobs = data.jobs.filter((job) => job.status !== 'cancelled' && jobMoney(data, job).balance > 0.001)
      // Identity check (Mr. Crowder, Dec 28, 2026): never auto-confirm unless the Zelle sender is the job's linked customer.
      const linkedCustomer = (job: Job): Customer | null => {
        if (!job.customerId) return null
        const found = data.customers.filter((entry) => entry.id === job.customerId)
        return found.length === 1 ? found[0]! : null
      }
      const senderRecords = data.customers.filter((entry) => zelleNameMatches(senderName, entry.name))
      const senderIsCustomer = (job: Job): string => {
        const customer = linkedCustomer(job)
        if (!customer) return `${jobPayCode(job)} has no single linked customer, so the sender cannot be verified.`
        if (!zelleNameMatches(senderName, customer.name)) return `The sender ${senderName || '(no name)'} is not the customer on ${jobPayCode(job)} (${customer.name}).`
        if (senderRecords.length > 1) return `The sender name matches ${senderRecords.length} customer records, so it is not clear who paid.`
        return ''
      }
      let target: Job | null = null
      let reason = ''
      const memoNumbers = jobNumbersInMemo(memo)
      const memoJobs = memoNumbers.length > 0 ? data.jobs.filter((job) => typeof job.jobNumber === 'number' && memoNumbers.includes(job.jobNumber)) : []
      if (memoJobs.length > 0) {
        // The memo names a job: only that job can be confirmed, and only if the balance and the sender both match.
        const memoMatches = memoJobs.filter((job) => job.status !== 'cancelled' && sameMoney(jobMoney(data, job).balance, amount))
        if (memoMatches.length > 1) reason = 'The memo names more than one job with that balance.'
        else if (memoMatches.length === 0) reason = `The job number in the memo (${memoJobs.map((job) => jobPayCode(job)).join(', ')}) does not have an open balance equal to this amount.`
        else {
          const problem = senderIsCustomer(memoMatches[0]!)
          if (problem) reason = problem
          else target = memoMatches[0]!
        }
      } else {
        if (senderRecords.length > 1) {
          reason = `The sender name matches ${senderRecords.length} customer records, so it is not clear who paid.`
        } else if (senderRecords.length === 1) {
          const customer = senderRecords[0]!
          const candidates = openJobs.filter((job) => job.customerId === customer.id && linkedCustomer(job)?.id === customer.id && sameMoney(jobMoney(data, job).balance, amount))
          if (candidates.length === 1) target = candidates[0]!
          else if (candidates.length > 1) reason = `${candidates.length} open jobs for this customer have that balance.`
          else {
            const openForCustomer = openJobs.filter((job) => job.customerId === customer.id)
            reason = openForCustomer.length > 0
              ? `The amount does not match the balance on ${openForCustomer.map((job) => jobPayCode(job)).join(', ')}.`
              : memoNumbers.length > 0
                ? 'The job number in the memo was not found, and this customer has no open job.'
                : 'This customer has no open job.'
          }
        } else {
          const sameAmount = openJobs.filter((job) => sameMoney(jobMoney(data, job).balance, amount))
          reason = sameAmount.length > 0
            ? `No customer record matches the sender name. ${sameAmount.length} open job${sameAmount.length === 1 ? ' has' : 's have'} this amount, but the sender is not verified as the customer.`
            : 'No customer record matches the sender name.'
        }
      }
      if (alreadyUsed) {
        target = null
        reason = 'This Chase transaction is already recorded on a payment.'
      }
      if (target) {
        try {
          const saved = await confirmZelleInData(data, target.id, amount, { senderName, transactionNumber })
          confirmed = { jobId: target.id, amount: saved.amount }
          record.outcome = 'confirmed'
          record.jobId = target.id
          return { outcome: 'confirmed', transactionNumber, jobId: target.id, jobCode: jobPayCode(target) }
        } catch (error) {
          if (!(error instanceof HttpError)) throw error
          confirmed = null
          reason = `${jobPayCode(target)} matched, but it could not be confirmed: ${error.message}`
        }
      }
      const row: UnmatchedZelle = {
        id: uid('zelleum'),
        senderName,
        amount,
        sentDate,
        transactionNumber,
        memo,
        gmailMessageId,
        reason: reason || 'No open job matches the sender name and amount.',
        createdAt: new Date().toISOString(),
      }
      data.unmatchedZelle.push(row)
      record.outcome = 'unmatched'
      record.unmatchedId = row.id
      audit(data, 'payment', `Unmatched Zelle #${transactionNumber} from ${senderName} for $${amount.toFixed(2)}. ${row.reason}`)
      return { outcome: 'unmatched', transactionNumber, unmatchedId: row.id, reason: row.reason }
    })
    return { result, confirmed }
  }

  /** Sends the Zelle receipt after an auto-confirm, exactly as after an office confirmation. */
  sendZelleReceiptAfterConfirm(jobId: string, amount: number) {
    this.trackBackground(this.afterZelleReceived(jobId, amount))
  }

  listUnmatchedZelle() {
    officeOnly()
    return this.read((data) => clone(data.unmatchedZelle ?? []))
  }

  /** Office applies an Unmatched Zelle item to a job with the same confirmation the office uses by hand. */
  async applyUnmatchedZelle(id: string, jobId: string) {
    officeOnly()
    let zelleBackground: { jobId: string; amount: number } | null = null
    return this.update(async (data) => {
      if (!Array.isArray(data.unmatchedZelle)) data.unmatchedZelle = []
      const row = must(data.unmatchedZelle.find((entry) => entry.id === id), 'That Unmatched Zelle item is not in the list.')
      if (!jobId) throw new HttpError(400, 'Pick a job.')
      if (data.payments.some((payment) => payment.zelleTransactionNumber === row.transactionNumber)) {
        throw new HttpError(409, 'That Chase transaction is already recorded on a payment.')
      }
      const saved = await confirmZelleInData(data, jobId, row.amount, { senderName: row.senderName, transactionNumber: row.transactionNumber })
      data.unmatchedZelle = data.unmatchedZelle.filter((entry) => entry.id !== id)
      const record = (data.zelleAlerts ?? []).find((entry) => entry.transactionNumber === row.transactionNumber)
      if (record) {
        record.outcome = 'applied'
        record.jobId = jobId
        record.unmatchedId = null
      }
      audit(data, 'payment', `Office applied Unmatched Zelle #${row.transactionNumber} to ${jobId}.`)
      zelleBackground = { jobId, amount: saved.amount }
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      return { payment: clone(saved.payment), money: jobMoney(data, job), paid: saved.paid }
    }).then((saved) => {
      const target = zelleBackground as { jobId: string; amount: number } | null
      if (target) this.trackBackground(this.afterZelleReceived(target.jobId, target.amount))
      return saved
    })
  }

  /** Office removes an Unmatched Zelle item that is not a customer payment. Nothing is marked paid. */
  async dismissUnmatchedZelle(id: string) {
    officeOnly()
    return this.update((data) => {
      if (!Array.isArray(data.unmatchedZelle)) data.unmatchedZelle = []
      const row = must(data.unmatchedZelle.find((entry) => entry.id === id), 'That Unmatched Zelle item is not in the list.')
      data.unmatchedZelle = data.unmatchedZelle.filter((entry) => entry.id !== id)
      const record = (data.zelleAlerts ?? []).find((entry) => entry.transactionNumber === row.transactionNumber)
      if (record) {
        record.outcome = 'dismissed'
        record.unmatchedId = null
      }
      audit(data, 'payment', `Office dismissed Unmatched Zelle #${row.transactionNumber} from ${row.senderName} for $${row.amount.toFixed(2)}. Nothing was marked paid.`)
      return { dismissed: true as const, id }
    })
  }

  listUnmatched() {
    officeOnly()
    return this.read((data) => clone(data.unmatchedPayments ?? []))
  }

  async attachUnmatched(id: string, jobId: string) {
    officeOnly()
    return this.update(async (data) => {
      const row = must((data.unmatchedPayments ?? []).find((entry) => entry.id === id), 'That unmatched payment is not in the list.')
      if (data.payments.some((payment) => payment.reference === row.stripePaymentId)) {
        throw new HttpError(409, 'That Stripe payment is already attached.')
      }
      const payment = await this.attachTapPayment(data, jobId, {
        paymentId: row.stripePaymentId,
        amount: row.amount,
        funding: row.funding,
        last4: row.last4,
        brand: row.brand,
      })
      data.unmatchedPayments = data.unmatchedPayments.filter((entry) => entry.id !== id)
      audit(data, 'payment', `Office attached Tap to Pay ${row.stripePaymentId} to ${jobId}.`)
      return { payment: clone(payment) }
    }).then((saved) => this.sendQueuedTapReceipts(saved))
  }

  async markTapPaid(jobId: string, input: { stripePaymentId?: string; amount?: number; funding?: string }) {
    officeOnly()
    const stripePaymentId = text(input.stripePaymentId, 80)
    if (!/^((pi|ch)_[A-Za-z0-9_]+)$/.test(stripePaymentId)) throw new HttpError(400, 'Enter the Stripe payment id.')
    return this.update(async (data) => {
      if (!Array.isArray(data.processedStripeIds)) data.processedStripeIds = []
      const existing = data.payments.find((payment) => payment.reference === stripePaymentId)
      if (existing) return { payment: clone(existing), already: true as const }
      const unmatched = (data.unmatchedPayments ?? []).find((row) => row.stripePaymentId === stripePaymentId || row.chargeId === stripePaymentId)
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      requirePayable(job, data)
      const amount = unmatched?.amount ?? (input.amount == null ? jobMoney(data, job).balance : amountOf(input.amount))
      const payment = await this.attachTapPayment(data, jobId, {
        paymentId: unmatched?.stripePaymentId ?? stripePaymentId,
        amount,
        funding: unmatched?.funding || String(input.funding ?? ''),
        last4: unmatched?.last4 ?? '',
        brand: unmatched?.brand ?? 'Card',
      })
      if (unmatched) data.unmatchedPayments = data.unmatchedPayments.filter((row) => row.id !== unmatched.id)
      if (!data.processedStripeIds.includes(payment.reference)) data.processedStripeIds.push(payment.reference)
      audit(data, 'payment', `Office marked ${jobId} paid by Tap to Pay ${payment.reference}.`)
      return { payment: clone(payment), already: false as const }
    }).then((saved) => this.sendQueuedTapReceipts(saved))
  }

  private requireStripeTest() {
    const kind = stripeKeyKind(process.env.STRIPE_SECRET_KEY)
    const publishable = publishableKeyKind(process.env.STRIPE_PUBLISHABLE_KEY)
    if (stripeKeyRefused(kind) || stripeKeyRefused(publishable)) {
      throw new HttpError(400, 'This build only accepts a Stripe test key. No charge was made.')
    }
    if (!stripeModeReady()) throw new HttpError(503, 'Stripe is not connected. Use the test buttons on this page.')
  }

  private async webhookMethod(paymentMethod: string | { id?: string } | undefined): Promise<MethodRead> {
    const id = typeof paymentMethod === 'string' ? paymentMethod : paymentMethod?.id ?? ''
    const secretKind = stripeKeyKind(process.env.STRIPE_SECRET_KEY)
    if (!id.startsWith('pm_') || (secretKind !== 'test' && !(secretKind === 'live' && livePaymentsOn()))) {
      return { method: 'card', funding: 'unknown', last4: '', brand: 'Card', country: '' }
    }
    const read = await readStripePaymentMethod({ secret: process.env.STRIPE_SECRET_KEY ?? '', paymentMethodId: id })
    if (!read.ok) return { method: 'card', funding: 'unknown', last4: '', brand: 'Card', country: '' }
    return read
  }

  private async settleIntent(token: string, intent: { id: string; status: string; amountCents: number; surchargeCents?: number }, method: MethodRead) {
    if (intent.status === 'processing') return this.recordStripePayment(token, intent.id, intent.amountCents, method, 'pending', intent.surchargeCents)
    if (intent.status === 'succeeded') return this.recordStripePayment(token, intent.id, intent.amountCents, method, 'succeeded', intent.surchargeCents)
    if (intent.status === 'requires_action' || intent.status === 'requires_confirmation') {
      return { paid: false as const, requiresAction: intent.status === 'requires_action', clientSecret: 'clientSecret' in intent ? String((intent as { clientSecret?: string }).clientSecret ?? '') : '', view: await this.payView(token) }
    }
    if (intent.status === 'requires_payment_method' || intent.status === 'canceled') {
      return this.recordStripePayment(token, intent.id, intent.amountCents, method, 'failed', intent.surchargeCents)
    }
    return { paid: false as const, view: await this.payView(token) }
  }

  private async recordStripePayment(
    token: string,
    reference: string,
    amountCents: number,
    method: MethodRead | { method: PayKind; funding: CardFunding | 'non_card'; last4: string; brand: string; country?: string },
    status: 'pending' | 'succeeded' | 'failed',
    surchargeCents?: number,
  ) {
    let receiptPaymentId: string | null = null
    return this.update(async (data) => {
      const view = this.publicPay(data, token)
      const job = must(data.jobs.find((entry) => entry.id === view.jobId), 'Job not found.')
      requirePayable(job, data)
      const existing = data.payments.find((entry) => entry.reference === reference)
      if (existing?.status === 'succeeded') return { paid: true as const, view: this.publicPay(data, token) }
      if (existing?.status === 'failed' && status !== 'succeeded') return { paid: false as const, view: this.publicPay(data, token) }
      if (view.balance <= 0 && !existing) return { paid: true as const, view }
      const fee = feeFor(view.balance, method.method, method.funding, method.country)
      const creditCap = feeFor(view.balance, method.method, 'credit', method.country).surcharge
      const total = round2(amountCents / 100)
      const quoted = surchargeCents == null ? null : round2(surchargeCents / 100)
      const blocked = method.funding === 'debit' || method.funding === 'prepaid' || method.funding === 'non_card' || Boolean(method.country && method.country !== 'US')
      let surcharge = 0
      if (quoted != null && quoted > 0 && !blocked && quoted <= creditCap + 0.001 && total + 0.001 >= round2(view.balance + quoted)) {
        surcharge = quoted
      } else if (quoted == null && method.funding === 'credit' && total + 0.001 >= round2(view.balance + fee.surcharge)) {
        surcharge = fee.surcharge
      }
      if (status !== 'failed' && amountCents > 0 && total + 0.001 < view.balance) {
        throw new HttpError(400, 'That checkout does not cover this job.')
      }
      const tip = status === 'failed' || amountCents <= 0 ? 0 : round2(Math.max(0, total - view.balance - surcharge))
      if (tip > 5000) throw new HttpError(400, 'That checkout amount does not match this job.')
      const payment: Payment = existing ?? {
        id: uid('pay'),
        jobId: view.jobId,
        method: method.method,
        status,
        amount: status === 'failed' ? 0 : view.balance,
        tip,
        surcharge: status === 'failed' ? 0 : surcharge,
        surchargePercent: status === 'failed' || surcharge <= 0 ? 0 : effectiveSurchargePercent(view.balance, surcharge),
        reference,
        brand: method.brand,
        last4: method.last4,
        createdAt: new Date().toISOString(),
        confirmedAt: null,
        ...actorStamp(),
      }
      if (existing) {
        existing.status = status
        existing.method = method.method
        existing.amount = status === 'failed' ? 0 : view.balance
        existing.tip = tip
        existing.surcharge = status === 'failed' ? 0 : surcharge
        existing.surchargePercent = status === 'failed' || surcharge <= 0 ? 0 : effectiveSurchargePercent(view.balance, surcharge)
        existing.brand = method.brand || existing.brand
        existing.last4 = method.last4 || existing.last4
      } else {
        data.payments.push(payment)
      }
      const saved = existing ?? payment
      if (status === 'succeeded') issueInvoice(data, saved)
      if (status === 'succeeded' && !saved.receiptQueuedAt) {
        saved.receiptQueuedAt = new Date().toISOString()
        receiptPaymentId = saved.id
      }
      audit(data, 'payment', stripePayCopy(`Stripe test payment ${saved.reference} ${status} for ${saved.amount.toFixed(2)}.`, `Stripe payment ${saved.reference} ${status} for ${saved.amount.toFixed(2)}.`))
      data.activity.push({
        id: uid('act'),
        jobId: view.jobId,
        text: status === 'succeeded'
          ? stripePayCopy('Customer paid on the Stripe TEST checkout. No live charge was made.', 'Customer paid on Stripe Checkout.')
          : status === 'pending'
            ? stripePayCopy('Stripe TEST payment is processing. The invoice waits until it settles. No live charge was made.', 'Stripe payment is processing. The invoice waits until it settles.')
            : stripePayCopy('Stripe TEST payment failed. No invoice was created.', 'Stripe payment failed. No invoice was created.'),
        createdAt: new Date().toISOString(),
      })
      if (status === 'succeeded') {
        await queueCrm(data, {
          kind: 'payment_recorded',
          jobId: view.jobId,
          summary: stripePayCopy('Stripe test payment recorded on the pay link. No live charge was made.', 'Stripe payment recorded on the pay link.'),
          customerContact: customerContactFor(job),
        })
        await completeIfPaid(data, job, 'Paid job marked completed.')
      }
      return { paid: status === 'succeeded', view: this.publicPay(data, token) }
    }).then((saved) => {
      const target = receiptPaymentId as string | null
      if (target) this.trackBackground(this.afterCardPayment(target))
      return saved
    })
  }

  /** Card receipt text/email, run after a successful card, payment-link, or Tap to Pay payment is saved. */
  private async afterCardPayment(paymentId: string) {
    try {
      const scratch = await this.read((data) => clone(data))
      const payment = scratch.payments.find((entry) => entry.id === paymentId)
      const job = payment && scratch.jobs.find((entry) => entry.id === payment.jobId)
      if (!payment || !job || payment.status !== 'succeeded') return
      if ((job.source === 'mister_brush' || job.payOnlyMisterBrush) && isStripePaidMethod(payment.method)) {
        await this.deliverMisterBrushPaidInvoice(payment.id)
        return
      }
      const before = scratch.activity.length
      await notifyCardReceived(scratch, job, payment)
      const added = scratch.activity.slice(before)
      if (added.length) await this.update((data) => { data.activity.push(...added) })
    } catch (error) {
      bootLog('card-receipt-send', { paymentId, status: 'error', message: bootErrorMessage(error) })
    }
  }

  /**
   * Owner decision (Dec 30, 2026): after a Stripe payment on a Mister Brush job, send the paid invoice
   * by text and email, like direct customers. Claimed once per payment. Other Mister Brush messages stay blocked.
   */
  private async deliverMisterBrushPaidInvoice(paymentId: string, options: { retryFailed?: boolean } = {}): Promise<MbInvoiceResult> {
    const claim = await this.update((data) => {
      const payment = data.payments.find((entry) => entry.id === paymentId)
      const job = payment && data.jobs.find((entry) => entry.id === payment.jobId)
      if (!payment || !job) return { ok: false as const, detail: 'Payment not found.' }
      if (job.source !== 'mister_brush' && !job.payOnlyMisterBrush) return { ok: false as const, detail: 'Not a Mister Brush job.' }
      if (payment.status !== 'succeeded' || !isStripePaidMethod(payment.method)) return { ok: false as const, detail: 'Only a successful Stripe payment sends this invoice.' }
      if (payment.mbInvoiceSentAt) return { ok: false as const, detail: 'The paid invoice was already sent for this payment.' }
      if (payment.mbInvoiceClaimedAt && !options.retryFailed) return { ok: false as const, detail: 'The paid invoice was already attempted for this payment.' }
      payment.mbInvoiceClaimedAt = new Date().toISOString()
      return { ok: true as const, detail: '' }
    })
    if (!claim.ok) return { status: 'skipped', detail: claim.detail }
    const scratch = await this.read((data) => clone(data))
    const payment = scratch.payments.find((entry) => entry.id === paymentId)!
    const job = scratch.jobs.find((entry) => entry.id === payment.jobId)!
    let result: MbInvoiceResult
    try {
      result = await sendMisterBrushPaidInvoice({ data: scratch, job, payment })
    } catch (error) {
      result = { status: 'failed', detail: bootErrorMessage(error) }
    }
    if (result.status === 'skipped' && result.detail === 'Sending is off.') {
      await this.update((data) => {
        const live = data.payments.find((entry) => entry.id === paymentId)
        if (live && !live.mbInvoiceSentAt) delete live.mbInvoiceClaimedAt
      })
      return result
    }
    const invoice = scratch.invoices?.find((entry) => entry.paymentId === paymentId)
    const text = result.status === 'sent'
      ? ('Mister Brush paid invoice ' + (invoice?.number ?? '') + ' ' + result.detail).replace(/\s+/g, ' ')
      : 'Mister Brush paid invoice not sent. ' + result.detail
    if (result.dndRestored === false) bootLog('mb-paid-invoice-dnd-restore-failed', { paymentId, jobId: job.id })
    await this.update((data) => {
      const live = data.payments.find((entry) => entry.id === paymentId)
      if (live && result.status === 'sent') live.mbInvoiceSentAt = new Date().toISOString()
      const liveInvoice = data.invoices?.find((entry) => entry.paymentId === paymentId)
      if (liveInvoice && result.status === 'sent') {
        liveInvoice.delivery = 'would_send'
        liveInvoice.preview = text
      }
      data.activity.push({ id: uid('act'), jobId: job.id, text, createdAt: new Date().toISOString() })
      if (result.dndRestored === false) {
        data.activity.push({ id: uid('act'), jobId: job.id, text: 'Office: DND or tags on this Mister Brush contact could not be restored after the invoice. Check HighLevel.', createdAt: new Date().toISOString() })
      }
    })
    return result
  }

  /** Owner-only: send a Mister Brush paid invoice for an earlier Stripe payment, once. */
  async resendMisterBrushPaidInvoice(invoiceId: string) {
    if (currentViewer()?.role !== 'owner') throw new AccessError(403, 'Only the owner can send this invoice.')
    const invoice = await this.read((data) => (data.invoices ?? []).find((entry) => entry.id === invoiceId))
    if (!invoice) throw new HttpError(404, 'Invoice not found.')
    return this.deliverMisterBrushPaidInvoice(invoice.paymentId, { retryFailed: true })
  }

  async addMessage(input: { jobId?: string; authorName?: string; authorRole?: Role; body?: string }) {
    const body = text(input.body, 1000)
    if (!body) throw new HttpError(400, 'Write a note first.')
    const authorRole: Role = input.authorRole === 'owner' ? 'owner' : 'technician'
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === input.jobId), 'Job not found.')
      ownJob(data, job.id)
      const message = {
        id: uid('msg'),
        jobId: String(input.jobId),
        authorName: text(input.authorName, 80) || (authorRole === 'owner' ? BRAND.owner : 'Technician'),
        authorRole,
        body,
        createdAt: new Date().toISOString(),
      }
      data.messages.push(message)
      await queueCrm(data, {
        kind: 'note_added',
        jobId: job.id,
        summary: 'A job note was added for the office. The customer was not emailed.',
        customerContact: customerContactFor(job),
      })
      return clone(message)
    })
  }

  async addReview(jobId: string, _channel?: 'sms' | 'email', _preview?: string) {
    return this.sendReview(jobId)
  }

  async sendReview(jobId: string, demoRole?: string | null) {
    const prep = await this.read((data) => {
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      ownJob(data, jobId)
      if (job.status !== 'completed') throw new HttpError(400, 'Finish the job before asking for a review.')
      const viewer = currentViewer()
      const technician = viewer?.role === 'technician' || (!viewer && demoRole === 'technician')
      const prior = data.reviews.find((entry) => entry.jobId === jobId && entry.sent)
      if (prior) {
        const channels = prior.channels ?? (prior.channel === 'both' ? ['sms', 'email'] : [prior.channel === 'email' ? 'email' : 'sms'])
        return {
          duplicate: {
            sent: true as const,
            duplicate: true as const,
            channels,
            detail: `Review request sent ✓ ${channelsLabel(channels)}`,
          },
        }
      }
      const customer = data.customers.find((entry) => entry.id === job.customerId)
      const contactId = data.crmLinks?.find((entry) => entry.kind === 'contact' && entry.localId === job.customerId)?.remoteId ?? ''
      return {
        duplicate: null,
        technician,
        customerName: customer?.name ?? '',
        phone: customer?.phone?.trim() ?? '',
        email: customer?.email?.trim() ?? '',
        misterBrush: isDnd(job),
        contactId,
      }
    })
    if (prep.duplicate) return prep.duplicate
    let phone = prep.phone
    let email = prep.email
    let tags: string[] = []
    let dnd = false
    const token = process.env.HIGHLEVEL_TOKEN?.trim() ?? ''
    const armed = !sampleDataOn() && highlevelSendOn() && Boolean(prep.contactId && token)
    const hlFetch = timedFetch(globalThis.fetch, 15_000)
    if (armed) {
      try {
        const contactRes = await hlFetch(`https://services.leadconnectorhq.com/contacts/${encodeURIComponent(prep.contactId)}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', Version: '2021-07-28' },
        })
        const contactBody = contactRes.ok ? await contactRes.json().catch(() => ({})) as { contact?: { phone?: string; email?: string; tags?: string[]; dnd?: boolean }; phone?: string; email?: string; tags?: string[]; dnd?: boolean } : {}
        const contact = contactBody.contact ?? contactBody
        if (typeof contact.phone === 'string') phone = contact.phone
        if (typeof contact.email === 'string') email = contact.email
        tags = Array.isArray(contact.tags) ? contact.tags.map(String) : []
        dnd = contact.dnd === true
      } catch {
        // Proceed with local contact info if lookup times out
      }
    }
    const plan = reviewRequestPlan({
      customerName: prep.customerName,
      phone,
      email,
      misterBrush: prep.misterBrush,
      dnd,
      tags,
    })
    if (plan.skip === 'dnd') {
      await this.update((data) => {
        data.activity.push({
          id: uid('act'),
          jobId,
          text: 'Not sent (Mister Brush/DND)',
          createdAt: new Date().toISOString(),
        })
      })
      if (prep.technician) throw new HttpError(403, 'Review request was not sent.')
      return { sent: false, duplicate: false, channels: [] as Array<'sms' | 'email'>, detail: 'Not sent (Mister Brush/DND)' }
    }
    if (plan.skip === 'neither') {
      return { sent: false, duplicate: false, channels: [] as Array<'sms' | 'email'>, detail: 'Not sent. No phone number or email.' }
    }
    if (!armed) {
      const reason = customerMessageSkip({
        sampleDataOn: sampleDataOn(),
        customerTexts: !sampleDataOn() && highlevelSendOn(),
        customerLinked: Boolean(prep.contactId),
        phone,
        email,
        dnd: prep.misterBrush || dnd,
        misterBrush: prep.misterBrush,
        need: 'phone-or-email',
      }) || 'Texting is off'
      return { sent: false, duplicate: false, channels: [] as Array<'sms' | 'email'>, detail: `Not sent. ${reason}.` }
    }
    const channels: Array<'sms' | 'email'> = []
    if (plan.sms) {
      try {
        const response = await hlFetch('https://services.leadconnectorhq.com/conversations/messages', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
          body: JSON.stringify({
            type: 'SMS',
            contactId: prep.contactId,
            message: plan.message,
            fromNumber: '+14704704078',
            toNumber: phone,
          }),
        })
        if (response.ok) channels.push('sms')
      } catch { /* timeout */ }
    }
    if (plan.email) {
      try {
        const response = await hlFetch('https://services.leadconnectorhq.com/conversations/messages', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
          body: JSON.stringify({
            type: 'Email',
            contactId: prep.contactId,
            emailFrom: BRAND.email,
            emailTo: email,
            subject: plan.subject,
            html: `<p>${plan.message}</p>`,
          }),
        })
        if (response.ok) channels.push('email')
      } catch { /* timeout */ }
    }
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      if (channels.length === 0) {
        data.activity.push({
          id: uid('act'),
          jobId,
          text: 'Review request not sent.',
          createdAt: new Date().toISOString(),
        })
        return { sent: false, duplicate: false, channels, detail: 'Not sent. HighLevel did not accept the message.' }
      }
      const channel = channels.length === 2 ? 'both' as const : channels[0] === 'email' ? 'email' as const : 'sms' as const
      data.reviews.push({
        id: uid('rev'),
        jobId,
        channel,
        channels,
        sent: true,
        preview: plan.message,
        createdAt: new Date().toISOString(),
      })
      const detail = `Review request sent ✓ ${channelsLabel(channels)}`
      data.activity.push({
        id: uid('act'),
        jobId,
        text: detail,
        createdAt: new Date().toISOString(),
      })
      await queueCrm(data, {
        kind: 'note_added',
        jobId,
        summary: detail,
        customerContact: customerContactFor(job),
      })
      return { sent: true, duplicate: false, channels, detail }
    })
  }

  async saveEstimate(input: Record<string, unknown>) {
    const lines = this.estimateLines(input.lines)
    return this.update((data) => {
      const customerId = text(input.customerId, 40)
      must(data.customers.find((entry) => entry.id === customerId), 'Pick a customer.')
      const viewer = currentViewer()
      let techId = input.techId ? text(input.techId, 40) : null
      if (viewer?.role === 'technician' && !techId) techId = viewer.techId
      if (techId) must(data.techs.find((entry) => entry.id === techId), 'Technician not found.')
      ownEstimate(techId)
      if (viewer?.role === 'technician') {
        const mine = data.jobs.some((job) => job.customerId === customerId && job.techId === viewer.techId)
          || data.estimates.some((estimate) => estimate.customerId === customerId && estimate.techId === viewer.techId)
        if (!mine) throw new AccessError(403, 'That customer is assigned to someone else.')
      }
      const jobId = text(input.jobId, 40) || null
      if (jobId) {
        const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
        ownJob(data, job.id)
        if (job.customerId !== customerId) throw new HttpError(400, 'That job is for a different customer.')
      }
      if (input.id) {
        const estimate = must(data.estimates.find((entry) => entry.id === input.id), 'Estimate not found.')
        ownEstimate(estimate.techId)
        if (estimate.status === 'signed') throw new HttpError(400, 'This estimate is already signed.')
        estimate.lines = lines
        estimate.note = text(input.note, 400)
        estimate.techId = techId
        if (jobId) estimate.jobId = jobId
        return clone(estimate)
      }
      const estimate: Estimate = {
        id: uid('est'),
        customerId,
        techId,
        status: 'draft',
        lines,
        note: text(input.note, 400),
        signatureName: '',
        signatureDataUrl: '',
        signedAt: null,
        createdAt: new Date().toISOString(),
        jobId,
      }
      data.estimates.push(estimate)
      return clone(estimate)
    })
  }

  private estimateLines(value: unknown): Estimate['lines'] {
    if (!Array.isArray(value) || value.length === 0) throw new HttpError(400, 'Add at least one line.')
    return value.slice(0, 12).map((line) => {
      const row = line as { name?: string; price?: number; quantity?: number; description?: string; catalogId?: string | null }
      const saved: Estimate['lines'][number] = { id: uid('eline'), name: text(row.name, 80) || 'Service', price: linePriceOf(row.price) }
      if (row.quantity !== undefined) {
        const quantity = Number(row.quantity)
        if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 999) throw new HttpError(400, 'Quantity needs to be between 1 and 999.')
        saved.quantity = quantity
      }
      if (row.description !== undefined) saved.description = text(row.description, 1000)
      if (row.catalogId === null) saved.catalogId = null
      else if (row.catalogId) saved.catalogId = String(row.catalogId)
      return saved
    })
  }

  async signEstimate(id: string, input: { signatureName?: string; signatureDataUrl?: string }) {
    const signatureName = text(input.signatureName, 80)
    const signatureDataUrl = String(input.signatureDataUrl ?? '')
    if (!signatureName) throw new HttpError(400, 'Type the name on the estimate.')
    if (!signatureDataUrl.startsWith('data:image/')) throw new HttpError(400, 'Add a signature first.')
    if (signatureDataUrl.length > 500_000) throw new HttpError(400, 'Signature file is too large.')
    return this.update(async (data) => {
      const estimate = must(data.estimates.find((entry) => entry.id === id), 'Estimate not found.')
      ownEstimate(estimate.techId)
      estimate.status = 'signed'
      estimate.signatureName = signatureName
      estimate.signatureDataUrl = signatureDataUrl
      estimate.signedAt = new Date().toISOString()
      const job = estimate.jobId ? data.jobs.find((entry) => entry.id === estimate.jobId) : data.jobs.find((entry) => entry.customerId === estimate.customerId && entry.techId === estimate.techId)
      if (job) {
        ownJob(data, job.id)
        const unpriced = unpricedCustomItem(job)
        if (unpriced) throw new HttpError(400, 'Set a price for ' + unpriced.name + ' before signing.')
        job.paySignName = signatureName
        job.paySignDataUrl = signatureDataUrl
        job.paySignedAt = estimate.signedAt
        stampSigned(job)
      }
      await queueCrm(data, {
        kind: 'estimate_signed',
        jobId: estimate.jobId,
        customerId: estimate.customerId,
        summary: `Estimate signed by ${signatureName}. Nothing was emailed.`,
        customerContact: customerContactFor(job),
      })
      return clone(estimate)
    })
  }

  async convertEstimate(id: string) {
    return this.update((data) => {
      const estimate = must(data.estimates.find((entry) => entry.id === id), 'Estimate not found.')
      ownEstimate(estimate.techId)
      if (estimate.status !== 'signed') throw new HttpError(400, 'Sign the estimate before making it a job.')
      if (estimate.jobId) return clone(must(data.jobs.find((job) => job.id === estimate.jobId), 'Job not found.'))
      const today = nyDateISO()
      const job: Job = {
        id: uid('job'),
        customerId: estimate.customerId,
        techId: estimate.techId,
        date: today,
        start: '09:00',
        end: '11:00',
        status: 'scheduled',
        source: 'direct',
        lines: estimate.lines.map((line) => {
          const item = line.catalogId === null ? undefined : data.catalog.find((entry) => entry.name === line.name)
          return {
            id: uid('line'),
            catalogId: item?.id ?? null,
            name: line.name,
            description: line.description ?? item?.description ?? '',
            price: line.price,
            quantity: line.quantity || 1,
            unit: item?.unit || 'job',
            standardPrice: item?.price ?? null,
            changedFromStandard: !item || line.price !== item.price || (line.quantity || 1) !== 1,
            partsMaterials: isMaterialsCategory(item?.category),
            checklist: checklistFrom(item?.checklist ?? ['Walk the job', 'Before and after photos', 'Customer walkthrough']),
          }
        }),
        customerNotes: estimate.note,
        officeNotes: 'Created from a signed sample estimate.',
        createdAt: new Date().toISOString(),
        paySignName: estimate.signatureName,
        paySignDataUrl: estimate.signatureDataUrl,
        paySignedAt: estimate.signedAt,
        paySignIp: '',
        signedTotal: null,
        originalLines: [],
        ...actorStamp(),
        updatedAt: new Date().toISOString(),
        payTerms: null,
        onMyWaySentAt: null,
        onMyWayTexted: false,
        arrivedAt: null,
        completedAt: null,
        estimateSignToken: '',
        estimateSignUrl: '',
        estimateRemoteId: '',
        estimateRemoteNumber: '',
        estimateRemoteStatus: '',
      }
      stampSigned(job)
      data.jobs.push(job)
      estimate.jobId = job.id
      data.activity.push({ id: uid('act'), jobId: job.id, text: 'Job created from a signed sample estimate.', createdAt: new Date().toISOString() })
      return clone(job)
    })
  }

  async setPayoutWeek(input: { techId?: string; weekStart?: string; status?: string }) {
    financeOnly()
    officeOnly()
    const techId = text(input.techId, 40)
    const weekStart = text(input.weekStart, 10)
    const status = text(input.status, 20)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) throw new HttpError(400, 'Pick a pay week.')
    if (status !== 'approved' && status !== 'paid' && status !== 'pending') throw new HttpError(400, 'Pick pending, approved, or paid.')
    return this.update((data) => {
      must(data.techs.find((entry) => entry.id === techId), 'Technician not found.')
      if (!Array.isArray(data.payoutWeeks)) data.payoutWeeks = []
      const weekEnd = addDays(weekStart, 6)
      const week = { start: weekStart, end: weekEnd, payoutDate: payoutDateForWeek(weekEnd, data.settings.payoutWeekday) }
      const breakdown = payoutBreakdown(data, techId, week)
      const amount = breakdown?.net ?? 0
      const existing = data.payoutWeeks.find((row) => row.techId === techId && row.weekStart === weekStart)
      const now = new Date().toISOString()
      if (existing) {
        existing.status = status
        existing.amount = amount
        existing.weekEnd = weekEnd
        existing.updatedAt = now
        existing.paidAt = status === 'paid' ? now : null
        existing.note = status === 'paid' ? `Marked paid for the week of ${weekStart}.` : `Marked ${status} for the week of ${weekStart}.`
        return clone(existing)
      }
      const row = {
        id: uid('payweek'),
        techId,
        weekStart,
        weekEnd,
        status: status as 'pending' | 'approved' | 'paid',
        amount,
        updatedAt: now,
        paidAt: status === 'paid' ? now : null,
        note: status === 'paid' ? `Marked paid for the week of ${weekStart}.` : `Marked ${status} for the week of ${weekStart}.`,
      }
      data.payoutWeeks.push(row)
      return clone(row)
    })
  }

  payoutCsv(weekStartRaw: string, techIdRaw?: string, demoRole?: string | null) {
    financeOnly()
    const viewer = currentViewer()
    const technician = viewer?.role === 'technician' || (!viewer && demoRole === 'technician')
    const weekStart = text(weekStartRaw, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) throw new HttpError(400, 'Pick a pay week.')
    const requested = techIdRaw ? text(techIdRaw, 40) : ''
    if (viewer?.role === 'technician' && requested && requested !== viewer.techId) {
      throw new HttpError(403, 'A technician can download only their own payout.')
    }
    const techId = viewer?.role === 'technician' ? (viewer.techId ?? '') : requested
    return this.read((data) => {
      const weekEnd = addDays(weekStart, 6)
      return payoutsCsv(data, {
        start: weekStart,
        end: weekEnd,
        payoutDate: payoutDateForWeek(weekEnd, data.settings.payoutWeekday),
      }, techId || undefined, { techView: technician })
    })
  }

  async addPayout(input: { techId?: string; amount?: number; note?: string }) {
    officeOnly()
    const amount = amountOf(input.amount, 'Payout')
    return this.update((data) => {
      must(data.techs.find((entry) => entry.id === input.techId), 'Technician not found.')
      const payout = {
        id: uid('payout'),
        techId: String(input.techId),
        amount,
        note: text(input.note, 160) || 'Sample payout recorded by the office. Not a real transfer.',
        createdAt: new Date().toISOString(),
      }
      data.payouts.push(payout)
      return clone(payout)
    })
  }

  async markSettlement(start: string, end: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
      throw new HttpError(400, 'Pick a week.')
    }
    officeOnly()
    return this.update((data) => {
      const existing = data.settlements.find((entry) => entry.start === start && entry.end === end)
      if (existing) return clone(existing)
      const settlement = {
        id: uid('settle'),
        start,
        end,
        note: 'Sample Sunday settlement. Not a real transfer to Mister Brush.',
        createdAt: new Date().toISOString(),
      }
      data.settlements.push(settlement)
      return clone(settlement)
    })
  }

  async ensureLocalAdmin() {
    if (authPlan().mode !== 'local') return
    const username = process.env.LOCAL_ADMIN_USERNAME?.trim().toLowerCase() ?? ''
    const password = process.env.LOCAL_ADMIN_PASSWORD ?? ''
    if (!username || password.length < 8) return
    await this.update((data) => {
      if (data.users.some((user) => user.username === username)) return
      const { passwordSalt, passwordHash } = hashPassword(password)
      const account: AppUser = {
        id: uid('user'),
        username,
        name: 'Office',
        role: 'owner',
        techId: null,
        passwordHash,
        passwordSalt,
        active: true,
        nameConfirmed: true,
      }
      data.users.push(account)
    })
  }

  async seedDemoTechUsers() {
    if (!sampleDataOn() || !process.env.DEMO_TECH_USERS?.trim()) return { changed: false, seeded: 0, techId: null as string | null }
    try {
      return await this.update((data) => {
        const result = applyDemoTechUsers(data)
        return { changed: result.seeded > 0, ...result }
      })
    } catch (error) {
      bootLog('demo-tech-users', { status: 'error', message: bootErrorMessage(error) })
      return { changed: false, seeded: 0, techId: null as string | null }
    }
  }

  async ensureAllowedUsers(fetchImpl: typeof fetch = globalThis.fetch) {
    if (this.allowedUsersReady) {
      if (await this.read((data) => allowedTechsMissing(data))) {
        await this.update((data) => {
          syncAllowedTechs(data)
        })
      }
      return
    }
    this.allowedUsersReady = true
    let users = [] as ReturnType<typeof parseAllowedUsers>
    try {
      users = parseAllowedUsers(process.env.ALLOWED_USERS)
    } catch {
      this.allowedUsersNote = 'ALLOWED_USERS is not valid JSON.'
    }
    if (highLevelUsersReady()) {
      try {
        const remote = await readHighLevelAllowedUsers(process.env, fetchImpl)
        if (remote) {
          users = remote
          this.allowedUsersNote = `The user list is saved in the HighLevel custom value “${ALLOWED_USERS_VALUE_NAME}”.`
        } else if (!this.allowedUsersNote) {
          this.allowedUsersNote = 'HighLevel did not return the user list. ALLOWED_USERS is the fallback.'
        }
      } catch {
        this.allowedUsersNote = 'HighLevel could not be read. ALLOWED_USERS is the fallback.'
      }
    } else if (!this.allowedUsersNote) {
      this.allowedUsersNote = sampleDataOn()
        ? 'Sample data is on, so the user list stays in this app until HighLevel is connected with sample data off. Copy ALLOWED_USERS into Render if the list must survive a restart.'
        : 'HighLevel is not connected. Copy the ALLOWED_USERS JSON into Render so the list survives a restart.'
    }
    if (users.length > 0 || ownerGoogleEmails().length > 0 || dispatcherGoogleEmail()) {
      await this.update((data) => {
        applyAllowedUsers(data, users, OWNER_TECH_ID)
        const dispatcherEmail = dispatcherGoogleEmail()
        if (dispatcherEmail && !data.googleAllowlist.some((entry) => entry.email === dispatcherEmail)) {
          data.googleAllowlist.push({
            id: uid('gacc'),
            email: dispatcherEmail,
            role: 'dispatcher',
            techId: null,
            name: 'Naomi',
            active: true,
          })
        }
        syncAllowedTechs(data)
      })
    }
    await this.seedDemoTechUsers()
    if (await this.read((data) => allowedTechsMissing(data))) {
      await this.update((data) => {
        syncAllowedTechs(data)
      })
    }
  }

  private async persistAllowedUsers(fetchImpl: typeof fetch = globalThis.fetch) {
    const entries = await this.read((data) => data.googleAllowlist.filter((entry) => entry.active && !ownerGoogleEmails().includes(entry.email)))
    const wrote = await writeHighLevelAllowedUsers(entries, process.env, fetchImpl).catch(() => false)
    if (wrote) {
      this.allowedUsersNote = `The user list is saved in the HighLevel custom value “${ALLOWED_USERS_VALUE_NAME}”.`
      return { durable: 'highlevel' as const, note: this.allowedUsersNote, allowedUsersJson: allowedUsersJson(entries) }
    }
    this.allowedUsersNote = highLevelUsersReady()
      ? 'HighLevel did not save the user list. Copy this ALLOWED_USERS JSON into Render before the next restart.'
      : 'Copy this ALLOWED_USERS JSON into Render so the list survives a restart. HighLevel saves it automatically once the token and location are set and sample data is off.'
    return { durable: 'env' as const, note: this.allowedUsersNote, allowedUsersJson: allowedUsersJson(entries) }
  }

  revokeSession(token: string) {
    if (!token) return
    this.revokedSessions.add(hashToken(token))
  }

  async viewerForToken(token: string) {
    await this.ensureAllowedUsers()
    if (!token) return null
    if (this.revokedSessions.has(hashToken(token))) return null
    if (authPlan().mode === 'google') {
      const claims = readGoogleSession(token, process.env.SESSION_SECRET?.trim() ?? '')
      if (claims) {
        const current = await this.read((data) => viewerForGoogleEmail(data, claims.email))
        if (current) return current
        return this.update((data) => viewerForGoogleEmail(data, claims.email, true))
      }
    }
    return this.read((data) => {
      const tokenHash = hashToken(token)
      const session = data.sessions.find((entry) => entry.tokenHash === tokenHash && entry.expiresAt > new Date().toISOString())
      const user = session ? data.users.find((entry) => entry.id === session.userId && entry.active) : undefined
      if (!user) return null
      if (authPlan().mode !== 'google') {
        return { role: user.role, techId: user.techId, name: user.name, userId: user.id }
      }
      return viewerForGoogleEmail(data, user.username.trim().toLowerCase())
    })
  }

  async login(username: string, password: string) {
    if (authPlan().mode !== 'local') throw new AccessError(503, 'Sign-in is not turned on.')
    await this.ensureLocalAdmin()
    return this.update((data) => {
      const name = username.trim().toLowerCase()
      const user = data.users.find((entry) => entry.username === name && entry.active)
      if (!user || !passwordMatches(password, user.passwordSalt, user.passwordHash)) {
        throw new AccessError(401, data.users.length === 0 ? 'The office login is not set up yet.' : 'That username or password is not right.')
      }
      if (passwordNeedsRehash(user.passwordHash)) {
        const next = hashPassword(password)
        user.passwordHash = next.passwordHash
        user.passwordSalt = next.passwordSalt
      }
      const { token, tokenHash } = newSessionToken()
      data.sessions.push({
        id: uid('sess'),
        userId: user.id,
        tokenHash,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
      })
      return { token, viewer: { role: user.role, techId: user.techId ?? '', name: user.name, userId: user.id } }
    })
  }

  async createAccount(input: { username?: string; password?: string; name?: string; role?: string; techId?: string | null }) {
    if (authPlan().mode !== 'local') throw new AccessError(503, 'Sign-in is not turned on.')
    officeOnly()
    const username = text(input.username, 40).toLowerCase()
    const password = String(input.password ?? '')
    const name = text(input.name, 80)
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new HttpError(400, 'Username needs 3 to 40 letters or numbers.')
    if (password.length < 8 || password.length > 200) throw new HttpError(400, 'Password needs at least 8 characters.')
    if (!name) throw new HttpError(400, 'Name is required.')
    const role: Role = input.role === 'owner' ? 'owner' : input.role === 'office' ? 'office' : input.role === 'dispatcher' ? 'dispatcher' : 'technician'
    const viewer = currentViewer()
    if (role === 'owner' && viewer && viewer.role !== 'owner') throw new AccessError(403, 'Only the owner can add another owner.')
    const techId = role === 'technician' ? text(input.techId, 40) : null
    if (role === 'technician' && !techId) throw new HttpError(400, 'Pick the technician this login belongs to.')
    const { passwordSalt, passwordHash } = hashPassword(password)
    return this.update((data) => {
      if (role === 'technician') must(data.techs.find((entry) => entry.id === techId), 'Technician not found.')
      if (data.users.some((entry) => entry.username === username)) throw new HttpError(400, 'That username is already used.')
      const account: AppUser = {
        id: uid('user'),
        username,
        name,
        role,
        techId,
        passwordHash,
        passwordSalt,
        active: true,
        nameConfirmed: true,
      }
      data.users.push(account)
      audit(data, 'user_change', `Login ${username} added as ${role}.`)
      return { id: account.id, username, name, role, techId }
    })
  }

  listAccounts() {
    officeOnly()
    return this.read((data) => data.users.map((user) => ({
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      techId: user.techId,
      active: user.active,
    })))
  }

  async disableAccount(id: string) {
    if (authPlan().mode !== 'local') throw new AccessError(503, 'Sign-in is not turned on.')
    officeOnly()
    return this.update((data) => {
      const user = must(data.users.find((entry) => entry.id === id), 'Login not found.')
      const viewer = currentViewer()
      if (viewer?.userId && viewer.userId === user.id) throw new HttpError(400, 'You cannot disable your own login.')
      if (user.role === 'owner' && viewer && viewer.role !== 'owner') throw new AccessError(403, 'Only the owner can disable an owner login.')
      if (user.role === 'owner' && data.users.filter((entry) => entry.role === 'owner' && entry.active).length < 2) {
        throw new HttpError(400, 'Keep at least one owner login.')
      }
      user.active = false
      data.sessions = data.sessions.filter((session) => session.userId !== user.id)
      audit(data, 'user_change', `Login ${user.username} disabled.`)
      return { id: user.id, username: user.username, active: false }
    })
  }

  auditLog() {
    ownerOnly()
    return this.read((data) => clone(data.auditLog ?? []))
  }

  tapTestState() {
    requireTapTestAccess()
    return this.read((data) => ({
      options: TAP_TEST_OPTIONS,
      records: clone(data.tapTestLog ?? []),
    }))
  }

  recordTapTest(optionId: string, actorName = '') {
    requireTapTestAccess()
    const option = tapTestOption(optionId)
    if (!option) throw new HttpError(400, 'That tap option is not on the list.')
    return this.update((data) => {
      if (!Array.isArray(data.tapTestLog)) data.tapTestLog = []
      const viewer = currentViewer()
      const named = actorName.trim().slice(0, 80)
      const record: TapTestRecord = {
        optionId: option.id,
        label: option.label,
        href: option.href,
        at: new Date().toISOString(),
        actor: viewer?.name || named || 'Sample demo',
      }
      data.tapTestLog.push(record)
      if (data.tapTestLog.length > 40) data.tapTestLog = data.tapTestLog.slice(-40)
      audit(data, 'tap_test', `${record.actor} tapped ${record.label}.`)
      return { record: clone(record), records: clone(data.tapTestLog) }
    })
  }

  exportCsv(kind: string) {
    ownerOnly()
    return this.read((data) => {
      if (kind === 'jobs') return jobsCsv(data)
      if (kind === 'invoices') return invoicesCsv(data)
      if (kind === 'payments') return paymentsCsv(data)
      throw new HttpError(400, 'Export jobs, invoices, or payments.')
    })
  }

  crmPreview() {
    officeOnly()
    return this.read((data) => crmDryRun(data))
  }

  calendarPreview() {
    officeOnly()
    return this.read((data) => clone(data.calendarOutbox ?? []))
  }

  async importPriceCsv(csv: string) {
    officeOnly()
    let rows
    try {
      rows = parsePriceCsv(csv)
    } catch (error) {
      throw new HttpError(400, error instanceof Error ? error.message : 'Could not read that CSV.')
    }
    return this.update((data) => {
      let added = 0
      let updated = 0
      for (const row of rows) {
        const existing = data.catalog.find((item) => item.category.toLowerCase() === row.category.toLowerCase() && item.name.toLowerCase() === row.item.toLowerCase())
        if (existing) {
          existing.unit = row.unit
          existing.price = round2(row.recommendedPrice)
          existing.sample = false
          updated += 1
        } else {
          data.catalog.push({
            id: uid('cat'),
            name: row.item,
            category: row.category,
            description: 'Imported price book item.',
            price: round2(row.recommendedPrice),
            checklist: ['Walk the job', 'Before and after photos', 'Customer walkthrough'],
            active: true,
            unit: row.unit,
            sortOrder: data.catalog.length + 1,
            sample: false,
          })
          added += 1
        }
      }
      audit(data, 'price_change', `Price book import added ${added} and updated ${updated}. Existing jobs were not changed.`)
      return { added, updated }
    })
  }

  async savePayRule(techId: string, input: Record<string, unknown>) {
    officeOnly()
    return this.update((data) => {
      const tech = must(data.techs.find((entry) => entry.id === techId), 'Technician not found.')
      const effectiveDate = text(input.effectiveDate, 10) || nyDateISO()
      if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) throw new HttpError(400, 'Pick an effective date.')
      if (input.payMode === 'flat' || input.payMode === 'percent' || input.payMode === 'percent_after_materials') tech.payMode = input.payMode
      if (input.commissionPercent != null) {
        const percent = Number(input.commissionPercent)
        if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new HttpError(400, 'Commission needs to be between 0% and 100%.')
        tech.commissionRate = round2(percent / 100)
      }
      if (input.flatByItem && typeof input.flatByItem === 'object') {
        const next: Record<string, number> = {}
        for (const [key, value] of Object.entries(input.flatByItem as Record<string, unknown>)) {
          const amount = Number(value)
          if (Number.isFinite(amount) && amount >= 0) next[key] = round2(amount)
        }
        tech.flatByItem = next
      }
      if (typeof input.tipsEnabled === 'boolean') tech.tipsEnabled = input.tipsEnabled
      if (input.tipSplit === 'tech' || input.tipSplit === 'house' || input.tipSplit === 'split') tech.tipSplit = input.tipSplit
      if (input.tipTechShare != null) {
        const share = Number(input.tipTechShare)
        if (!Number.isFinite(share) || share < 0 || share > 1) throw new HttpError(400, 'Tip share needs to be between 0 and 1.')
        tech.tipTechShare = round2(share)
      }
      if (typeof input.zips === 'string' || Array.isArray(input.areas)) {
        let zips: string[]
        try {
          zips = typeof input.zips === 'string'
            ? parseZips(input.zips)
            : parseZips((input.areas as { value?: string }[]).map((area) => String(area.value ?? '')).join(' '))
        } catch (error) {
          throw new HttpError(400, error instanceof Error ? error.message : 'ZIP codes need to be 5 digits.')
        }
        assignZips(data, tech.id, zips)
      }
      const viewer = currentViewer()
      const payLabel = tech.payMode === 'flat' ? 'flat pay' : tech.payMode === 'percent_after_materials' ? `${Math.round(tech.commissionRate * 100)}% after parts and materials` : `${Math.round(tech.commissionRate * 100)}% of the job total`
      const detail = `${tech.name}: ${payLabel}, tips ${tech.tipsEnabled ? '100% to the tech' : 'off'}, ZIPs ${tech.areas.map((area) => area.value).join(', ') || 'none'}. Effective ${effectiveDate}. Past completed jobs keep the earlier rule.`
      data.payRuleLog.push({
        id: uid('payrule'),
        techId: tech.id,
        at: new Date().toISOString(),
        effectiveDate,
        actor: viewer?.name ?? 'Sample demo',
        actorUserId: viewer?.userId ?? null,
        detail,
      })
      audit(data, 'pay_rule', detail)
      return clone(tech)
    })
  }

  payAdmin() {
    officeOnly()
    return this.read((data) => ({
      techs: clone(currentViewer()?.role === 'owner' || !currentViewer() ? data.techs : data.techs.map(stripHome)),
      catalog: clone(data.catalog),
      payRuleLog: clone(data.payRuleLog ?? []),
      zipMoves: clone(data.zipMoves ?? []),
      googleAllowlist: clone(data.googleAllowlist ?? []),
    }))
  }

  async moveZip(input: { zip?: string; toTechId?: string }) {
    officeOnly()
    const zip = String(input.zip ?? '').trim()
    if (!/^\d{5}$/.test(zip)) throw new HttpError(400, 'Enter a 5-digit ZIP code.')
    const toTechId = text(input.toTechId, 40)
    return this.update((data) => {
      must(data.techs.find((tech) => tech.id === toTechId), 'Pick a technician.')
      const holder = data.techs.find((tech) => tech.areas.some((area) => area.value === zip))
      if (holder?.id === toTechId) return { zip, toTechId, moved: false }
      const next = new Set((data.techs.find((tech) => tech.id === toTechId)?.areas ?? []).map((area) => area.value))
      next.add(zip)
      assignZips(data, toTechId, [...next])
      return { zip, toTechId, moved: true }
    })
  }

  async updateJobLines(jobId: string, lines: unknown, demoRole?: string | null) {
    if (!Array.isArray(lines) || lines.length === 0) throw new HttpError(400, 'Keep at least one line on the job.')
    void demoRole
    return this.update((data) => {
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      ownJob(data, jobId)
      if (signedJob(job, data)) throw new HttpError(400, 'After signing, change items with a change order.')
      const linkBefore = snapshotEstimateLink(data, job)
      const catalogBefore = JSON.stringify(data.catalog)
      for (const raw of lines) {
        const line = raw as { id?: string; catalogId?: string | null; name?: string; price?: number; quantity?: number; partsMaterials?: boolean }
        const previous = line.id ? job.lines.find((entry) => entry.id === line.id) : undefined
        const quantity = Number(line.quantity ?? previous?.quantity ?? 1)
        const price = linePriceOf(line.price ?? previous?.price)
        const catalogId = previous?.catalogId ?? (line.catalogId ? String(line.catalogId) : null)
        const item = catalogId ? data.catalog.find((entry) => entry.id === catalogId) : undefined
        const standard = item?.price ?? previous?.standardPrice ?? null
        const viewer = currentViewer()
        if (typeof line.partsMaterials === 'boolean' && viewer && viewer.role === 'technician') {
          throw new HttpError(403, 'The office sets the parts and materials flag.')
        }
        const partsMaterials = typeof line.partsMaterials === 'boolean'
          ? line.partsMaterials
          : previous?.partsMaterials ?? isMaterialsCategory(item?.category)
        const next = {
          id: previous?.id ?? uid('line'),
          catalogId,
          name: text(line.name, 80) || previous?.name || 'Custom line',
          description: text((line as { description?: string }).description, 1000) || previous?.description || item?.description || '',
          price,
          quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
          unit: previous?.unit || item?.unit || 'job',
          standardPrice: standard,
          changedFromStandard: !catalogId || (standard != null && price !== standard) || quantity !== 1,
          partsMaterials,
          checklist: previous?.checklist ?? checklistFrom(item?.checklist ?? ['Walk the job', 'Before and after photos', 'Customer walkthrough']),
        }
        if (previous) Object.assign(previous, next)
        else job.lines.push(next)
      }
      job.updatedAt = new Date().toISOString()
      Object.assign(job, actorStamp())
      if (JSON.stringify(data.catalog) !== catalogBefore) throw new HttpError(500, 'A job line must not change the standard price book.')
      audit(data, 'price_change', `Job ${job.id} lines were changed on that job only.`)
      clearChangedEstimateLink(data, job, linkBefore)
      syncDraftEstimate(data, job)
      return clone(job)
    })
  }

  async saveJobItems(jobId: string, lines: unknown, demoRole?: string | null) {
    const proposed = this.proposedLines(lines)
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      ownJob(data, jobId)
      void demoRole
      if (!signedJob(job, data)) {
        const previousTotal = jobPrice(job)
        const linkBefore = snapshotEstimateLink(data, job)
        this.applyProposedLines(data, job, proposed)
        clearChangedEstimateLink(data, job, linkBefore)
        syncDraftEstimate(data, job)
        const nextTotal = jobPrice(job)
        const actor = historyEntry('').actor
        const detail = `${actor} changed estimate items on ${jobCode(job)} from $${previousTotal.toFixed(2)} to $${nextTotal.toFixed(2)}.`
        audit(data, 'price_change', detail)
        data.activity.push({ id: uid('act'), jobId: job.id, text: detail, createdAt: new Date().toISOString() })
        await queueCrm(data, {
          kind: 'note_added',
          jobId: job.id,
          summary: detail,
          customerContact: customerContactFor(job),
        })
        return { mode: 'estimate' as const, job: clone(job), changeOrder: null }
      }
      stampSigned(job)
      const previous = snapshotLines(job.lines)
      const next = proposed.map((line) => ({
        id: line.id,
        catalogId: line.catalogId,
        name: line.name,
        description: line.description,
        quantity: line.quantity,
        price: line.price,
      }))
      const diff = diffLines(previous, next)
      if (diff.added.length + diff.removed.length + diff.changed.length === 0) {
        throw new HttpError(400, 'Change at least one item before saving a change order.')
      }
      if (!Array.isArray(data.changeOrders)) data.changeOrders = []
      let order = pendingChangeOrder(data, job.id)
      const actor = historyEntry('')
      if (!order) {
        const number = data.changeOrders.filter((entry) => entry.jobId === job.id).length + 1
        order = {
          id: uid('co'),
          jobId: job.id,
          number,
          status: 'pending',
          previousLines: previous,
          lines: next,
          added: diff.added,
          removed: diff.removed,
          changed: diff.changed,
          previousTotal: lineTotal(previous),
          newTotal: lineTotal(next),
          token: uid('cosign'),
          signatureName: '',
          signatureDataUrl: '',
          signedAt: null,
          createdAt: new Date().toISOString(),
          createdByName: actor.actor,
          createdByUserId: currentViewer()?.userId ?? null,
          history: [historyEntry(`Change order CO${number} created. New total $${lineTotal(next).toFixed(2)}.`)],
        }
        data.changeOrders.push(order)
        reopenIfSettled(data, job)
      } else {
        order.lines = next
        order.added = diff.added
        order.removed = diff.removed
        order.changed = diff.changed
        order.newTotal = lineTotal(next)
        order.history.push(historyEntry(`Change order CO${order.number} updated. New total $${order.newTotal.toFixed(2)}.`))
      }
      job.updatedAt = new Date().toISOString()
      const detail = `${actor.actor} saved change order CO${order.number} on ${jobCode(job)}. New total $${order.newTotal.toFixed(2)}.`
      audit(data, 'change_order', detail)
      data.activity.push({ id: uid('act'), jobId: job.id, text: detail, createdAt: new Date().toISOString() })
      await queueCrm(data, {
        kind: 'note_added',
        jobId: job.id,
        summary: detail,
        customerContact: customerContactFor(job),
      })
      return { mode: 'change_order' as const, job: clone(job), changeOrder: clone(order) }
    })
  }

  changeOrderView(token: string) {
    return this.read((data) => this.publicChangeOrder(data, token))
  }

  async signChangeOrder(jobId: string, orderId: string, input: { signatureName?: string; signatureDataUrl?: string }) {
    return this.update((data) => {
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      ownJob(data, jobId)
      const order = must((data.changeOrders ?? []).find((entry) => entry.id === orderId && entry.jobId === jobId), 'Change order not found.')
      this.applyChangeOrderSignature(data, job, order, input)
      return clone(order)
    })
  }

  async signChangeOrderToken(token: string, input: { signatureName?: string; signatureDataUrl?: string }) {
    return this.update((data) => {
      const order = must((data.changeOrders ?? []).find((entry) => entry.token === token), 'This change order link is not available.')
      const job = must(data.jobs.find((entry) => entry.id === order.jobId), 'Job not found.')
      this.applyChangeOrderSignature(data, job, order, input)
      return this.publicChangeOrder(data, token)
    })
  }

  async sendChangeOrderLink(jobId: string, orderId: string, origin: string) {
    if (!/^https?:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin)) throw new HttpError(400, 'Could not build the signing link.')
    const prep = await this.read((data) => {
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      ownJob(data, jobId)
      const order = must((data.changeOrders ?? []).find((entry) => entry.id === orderId && entry.jobId === jobId), 'Change order not found.')
      if (order.status === 'signed') throw new HttpError(400, 'This change order is already signed.')
      if (isDnd(job)) throw new HttpError(400, 'Mister Brush jobs are do-not-disturb. No text is sent to this customer.')
      const url = `${origin}/change-order/${order.token}`
      const customer = data.customers.find((entry) => entry.id === job.customerId)
      const phone = customer?.phone?.trim() ?? ''
      const email = customer?.email?.trim() ?? ''
      // Owner rule (Dec 28, 2026): when the customer has an email, always send it to both text and email.
      const canText = phone.replace(/\D/g, '').length >= 10
      const canEmail = email.includes('@') && !email.toLowerCase().includes('enterprisescrowder')
      const contactId = data.crmLinks?.find((entry) => entry.kind === 'contact' && entry.localId === job.customerId)?.remoteId ?? ''
      const skip = customerMessageSkip({
        sampleDataOn: sampleDataOn(),
        customerTexts: !sampleDataOn() && highlevelSendOn(),
        customerLinked: Boolean(contactId),
        phone,
        email: canEmail ? email : '',
        dnd: isDnd(job),
        misterBrush: job.source === 'mister_brush',
        need: canText || !canEmail ? 'phone' : 'email',
      })
      return { url, phone, email, canText, canEmail, contactId, skip, number: order.number }
    })
    let texted = false
    let emailed = false
    let detail = prep.canText && prep.canEmail ? 'Signing link is ready. Nothing was texted or emailed.' : prep.canEmail ? 'Signing link is ready. Nothing was emailed.' : 'Signing link is ready. Nothing was texted.'
    if (prep.skip) detail = `${detail} ${prep.skip}.`
    if (!prep.skip && !sampleDataOn() && highlevelSendOn() && (prep.canText || prep.canEmail)) {
      const token = process.env.HIGHLEVEL_TOKEN?.trim() ?? ''
      if (prep.contactId && token) {
        const message = `Express Air Solutions: please sign change order CO${prep.number} here ${prep.url}. Questions? Call (470) 470-4078.`
        const lines: string[] = []
        const send = (body: Record<string, unknown>) => timedFetch(globalThis.fetch, 15_000)('https://services.leadconnectorhq.com/conversations/messages', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' },
          body: JSON.stringify(body),
        })
        if (prep.canText) {
          try {
            const response = await send({ type: 'SMS', contactId: prep.contactId, message, fromNumber: '+14704704078', toNumber: prep.phone })
            texted = response.ok
            lines.push(texted ? 'Signing link texted from (470) 470-4078.' : 'The signing link was not texted.')
          } catch {
            lines.push('The signing link could not be texted (timeout). Try again.')
          }
        }
        if (prep.canEmail) {
          try {
            const response = await send({ type: 'Email', contactId: prep.contactId, emailFrom: BRAND.email, emailTo: prep.email, subject: 'Your Express Air Solutions change order', html: `<p>${message}</p>` })
            emailed = response.ok
            lines.push(emailed ? 'Signing link emailed from support@expressairsolutions.com.' : 'The signing link was not emailed.')
          } catch {
            lines.push('The signing link could not be emailed (timeout). Try again.')
          }
        }
        detail = lines.join(' ') || detail
        if (!texted && !emailed && lines.length) detail += ' Nothing was sent.'
      }
    }
    return this.update((data) => {
      const order = must((data.changeOrders ?? []).find((entry) => entry.id === orderId && entry.jobId === jobId), 'Change order not found.')
      const history = texted && emailed
        ? `Signing link texted and emailed for CO${order.number}.`
        : texted ? `Signing link texted for CO${order.number}.`
          : emailed ? `Signing link emailed for CO${order.number}.`
            : `Signing link created for CO${order.number}. Nothing was sent.`
      order.history.push(historyEntry(history))
      return { url: prep.url, texted, emailed, detail, changeOrder: clone(order) }
    })
  }

  private proposedLines(lines: unknown): JobLine[] {
    if (!Array.isArray(lines) || lines.length === 0) throw new HttpError(400, 'Keep at least one line on the job.')
    return lines.slice(0, 20).map((raw) => {
      const line = raw as { id?: string; catalogId?: string | null; name?: string; description?: string; price?: number; quantity?: number }
      const quantity = Number(line.quantity ?? 1)
      return {
        id: line.id ? String(line.id) : uid('line'),
        catalogId: line.catalogId ? String(line.catalogId) : null,
        name: text(line.name, 80) || 'Custom line',
        description: text(line.description, 1000),
        price: linePriceOf(line.price),
        quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
        unit: 'job',
        standardPrice: null,
        changedFromStandard: true,
        partsMaterials: false,
        checklist: [],
      }
    })
  }

  private applyProposedLines(data: StoreData, job: Job, proposed: JobLine[]) {
    const catalogBefore = JSON.stringify(data.catalog)
    job.lines = proposed.map((line) => {
      const previous = job.lines.find((entry) => entry.id === line.id)
      const item = line.catalogId ? data.catalog.find((entry) => entry.id === line.catalogId) : undefined
      const standard = item?.price ?? previous?.standardPrice ?? null
      return {
        id: previous?.id ?? line.id,
        catalogId: previous?.catalogId ?? line.catalogId,
        name: line.name,
        description: line.description || previous?.description || item?.description || '',
        price: line.price,
        quantity: line.quantity,
        unit: previous?.unit || item?.unit || 'job',
        standardPrice: standard,
        changedFromStandard: !(previous?.catalogId ?? line.catalogId) || (standard != null && line.price !== standard) || line.quantity !== 1,
        partsMaterials: previous?.partsMaterials ?? isMaterialsCategory(item?.category),
        checklist: previous?.checklist ?? checklistFrom(item?.checklist ?? ['Walk the job', 'Before and after photos', 'Customer walkthrough']),
      }
    })
    job.updatedAt = new Date().toISOString()
    Object.assign(job, actorStamp())
    if (JSON.stringify(data.catalog) !== catalogBefore) throw new HttpError(500, 'A job line must not change the standard price book.')
  }

  private applyChangeOrderSignature(data: StoreData, job: Job, order: ChangeOrder, input: { signatureName?: string; signatureDataUrl?: string }) {
    const signatureName = text(input.signatureName, 80)
    const signatureDataUrl = String(input.signatureDataUrl ?? '')
    if (order.status === 'signed') throw new HttpError(400, 'This change order is already signed.')
    if (!signatureName) throw new HttpError(400, 'Type your name before signing.')
    if (!signatureDataUrl.startsWith('data:image/')) throw new HttpError(400, 'Add a signature first.')
    if (signatureDataUrl.length > 500_000) throw new HttpError(400, 'Signature file is too large.')
    this.applyProposedLines(data, job, order.lines.map((line) => ({
      id: line.id,
      catalogId: line.catalogId,
      name: line.name,
      description: line.description,
      price: line.price,
      quantity: line.quantity,
      unit: 'job',
      standardPrice: null,
      changedFromStandard: true,
      partsMaterials: false,
      checklist: [],
    })))
    order.status = 'signed'
    order.signatureName = signatureName
    order.signatureDataUrl = signatureDataUrl
    order.signedAt = new Date().toISOString()
    order.history.push({
      at: order.signedAt,
      actor: signatureName,
      role: 'customer',
      detail: `Customer signed change order CO${order.number}. New total $${order.newTotal.toFixed(2)}.`,
    })
    job.signedTotal = order.newTotal
    data.activity.push({
      id: uid('act'),
      jobId: job.id,
      text: `Customer signed change order CO${order.number} as ${signatureName}.`,
      createdAt: order.signedAt,
    })
    audit(data, 'change_order', `Change order CO${order.number} on ${job.id} was signed by ${signatureName}.`)
  }

  private publicChangeOrder(data: StoreData, token: string) {
    const order = must((data.changeOrders ?? []).find((entry) => entry.token === token), 'This change order link is not available.')
    const job = must(data.jobs.find((entry) => entry.id === order.jobId), 'Job not found.')
    const customer = must(data.customers.find((entry) => entry.id === job.customerId), 'Customer not found.')
    return {
      token,
      jobId: job.id,
      customerName: customer.name,
      number: order.number,
      status: order.status,
      added: order.added,
      removed: order.removed,
      changed: order.changed,
      previousTotal: order.previousTotal,
      newTotal: order.newTotal,
      lines: order.lines,
      signatureName: order.signatureName,
      signedAt: order.signedAt,
      business: BRAND.name,
      phone: BRAND.phone,
      email: BRAND.email,
    }
  }

  async listGoogleAllowlist() {
    ownerOnly()
    await this.ensureAllowedUsers()
    const rows = await this.read((data) => clone(data.googleAllowlist ?? []))
    const owners = ownerGoogleEmails()
    for (const email of owners) {
      if (!rows.some((row) => row.email === email)) {
        rows.push({ id: `owner_${email}`, email, role: 'owner', techId: null, name: 'Mr. Crowder', active: true })
      }
    }
    const visible = rows.filter((row) => row.active || owners.includes(row.email))
    return {
      users: visible.map((row) => ({ ...row, locked: owners.includes(row.email) })),
      note: this.allowedUsersNote,
      allowedUsersJson: allowedUsersJson(visible),
    }
  }

  async googleAllowMatches(emailInput: string, nameInput: string) {
    ownerOnly()
    await this.ensureAllowedUsers()
    const email = text(emailInput, 120).toLowerCase()
    const name = text(nameInput, 80)
    return this.read((data) => ({ matches: techMatches(data, email, name) }))
  }

  async saveGoogleAllow(input: { email?: string; role?: string; techId?: string | null; name?: string; commissionPercent?: number; homeAddress?: string; phone?: string; reuseTechId?: string; createNew?: boolean }) {
    ownerOnly()
    await this.ensureAllowedUsers()
    const email = text(input.email, 120).toLowerCase()
    if (!email.includes('@') || email.includes(' ')) throw new HttpError(400, 'Enter the Google account email.')
    const role: Role = input.role === 'owner' ? 'owner' : input.role === 'office' ? 'office' : input.role === 'dispatcher' ? 'dispatcher' : 'technician'
    const name = text(input.name, 80)
    let techId = role === 'technician' ? text(input.reuseTechId || input.techId, 40) : null
    const createNew = input.createNew === true
    const commissionPercent = input.commissionPercent == null || input.commissionPercent === ('' as unknown) ? 30 : Number(input.commissionPercent)
    if (role === 'technician' && (!Number.isFinite(commissionPercent) || commissionPercent < 0 || commissionPercent > 100)) {
      throw new HttpError(400, 'Commission needs to be between 0% and 100%.')
    }
    const phone = text(input.phone, 40)
    if (phone && (!/^[+()0-9.\-\s]+$/.test(phone) || phone.replace(/\D/g, '').length < 7)) {
      throw new HttpError(400, 'Enter a valid phone number or leave it blank.')
    }
    const homeAddress = role === 'technician' ? text(input.homeAddress, 160) : ''
    const homePoint = homeAddress ? await lookupGeocode(homeAddress) : null
    const saved = await this.update((data) => {
      if (role === 'technician') {
        if (!techId) {
          if (!name) throw new HttpError(400, 'Enter the technician name.')
          const prior = data.googleAllowlist.find((entry) => entry.email === email)
          if (prior?.techId && data.techs.some((tech) => tech.id === prior.techId)) techId = prior.techId
          else if (!createNew) {
            const matches = techMatches(data, email, name)
            if (matches.length > 0) {
              throw new HttpError(409, 'A technician with that email or name is already on the list. Reuse that record or create a new one.', { matches })
            }
          }
          if (!techId) {
            techId = `tech_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'new'}`
            if (data.techs.some((tech) => tech.id === techId)) techId = `${techId}_${uid('t').slice(-4)}`
          }
        }
        let tech = data.techs.find((entry) => entry.id === techId)
        if (!tech) {
          tech = {
            id: techId,
            name: name || techId,
            phone: '',
            commissionRate: commissionPercent / 100,
            color: '#1B354B',
            active: true,
            payMode: 'percent',
            flatByItem: {},
            tipsEnabled: true,
            tipSplit: 'tech',
            tipTechShare: 1,
            areas: [],
          }
          data.techs.push(tech)
        } else {
          tech.active = true
          if (name) tech.name = name
          tech.commissionRate = commissionPercent / 100
        }
        if (homePoint) {
          tech.homeAddress = homeAddress
          tech.homeLat = homePoint.lat
          tech.homeLng = homePoint.lng
        }
      }
      const existing = data.googleAllowlist.find((entry) => entry.email === email)
      if (existing) {
        existing.role = role
        existing.techId = techId
        existing.active = true
        if (name) existing.name = name
        if (role === 'technician') {
          existing.commissionRate = commissionPercent / 100
          if (homeAddress) existing.homeAddress = homeAddress
        }
      } else {
        data.googleAllowlist.push({
          id: uid('gacc'),
          email,
          role,
          techId,
          name: name || (role === 'dispatcher' ? 'Naomi' : ''),
          active: true,
          commissionRate: role === 'technician' ? commissionPercent / 100 : undefined,
          homeAddress: homeAddress || undefined,
        })
      }
      if (phone) {
        const entry = data.googleAllowlist.find((row) => row.email === email)
        if (entry) entry.phone = phone
        const linked = techId ? data.techs.find((entry) => entry.id === techId) : undefined
        if (linked) linked.phone = phone
      }
      const user = data.users.find((entry) => entry.username === email)
      if (user) {
        user.role = role
        user.techId = techId
        user.active = true
        if (name) user.name = name
      }
      syncAllowedTechs(data)
      audit(data, 'user_change', `Google account ${email} allowed as ${role}.`)
      return { email, role, techId }
    })
    const durable = await this.persistAllowedUsers()
    return { ...saved, ...durable }
  }

  async removeGoogleAllow(emailInput: string) {
    ownerOnly()
    await this.ensureAllowedUsers()
    const email = text(emailInput, 120).toLowerCase()
    if (ownerGoogleEmails().includes(email)) throw new HttpError(400, 'The owner email stays on. It comes from OWNER_GOOGLE_EMAILS.')
    await this.update((data) => {
      const entry = data.googleAllowlist.find((row) => row.email === email)
      if (!entry) throw new HttpError(404, 'That Google account is not on the list.')
      entry.active = false
      const userIds = new Set(data.users.filter((row) => row.username === email).map((row) => row.id))
      for (const user of data.users) {
        if (user.username === email) user.active = false
      }
      data.sessions = data.sessions.filter((session) => !userIds.has(session.userId))
      audit(data, 'user_change', `Google account ${email} removed.`)
    })
    const durable = await this.persistAllowedUsers()
    return { email, removed: true, ...durable }
  }

  async changeGoogleAllowEmail(fromInput: string, toInput: string) {
    ownerOnly()
    await this.ensureAllowedUsers()
    const from = text(fromInput, 120).toLowerCase()
    const to = text(toInput, 120).toLowerCase()
    if (!to.includes('@') || to.includes(' ')) throw new HttpError(400, 'Enter the Google account email.')
    if (ownerGoogleEmails().includes(from)) throw new HttpError(400, 'The owner email stays on. It comes from OWNER_GOOGLE_EMAILS.')
    if (from === to) return { email: to, changed: false }
    await this.update((data) => {
      const entry = data.googleAllowlist.find((row) => row.email === from)
      if (!entry) throw new HttpError(404, 'That Google account is not on the list.')
      if (data.googleAllowlist.some((row) => row.email === to)) throw new HttpError(400, 'That Google email is already on the list.')
      entry.email = to
      const user = data.users.find((row) => row.username === from)
      if (user) user.username = to
      audit(data, 'user_change', `Google account ${from} changed to ${to}.`)
    })
    const durable = await this.persistAllowedUsers()
    return { email: to, changed: true, ...durable }
  }

  async archiveTech(techIdInput: string) {
    ownerOnly()
    const techId = text(techIdInput, 40)
    if (techId === OWNER_TECH_ID) throw new HttpError(400, 'The owner technician stays on the list.')
    return this.update((data) => {
      const tech = must(data.techs.find((entry) => entry.id === techId), 'Technician not found.')
      const jobs = data.jobs.filter((job) => job.techId === techId).length
      if (jobs > 0) throw new HttpError(400, 'Move this technician’s jobs to another record before archiving.')
      if (data.googleAllowlist.some((entry) => entry.active && entry.techId === techId)) {
        throw new HttpError(400, 'Remove the allowed user before archiving this technician.')
      }
      tech.active = false
      audit(data, 'user_change', `Technician ${tech.name} archived.`)
      return { techId, archived: true }
    })
  }

  async deleteTech(techIdInput: string) {
    ownerOnly()
    const techId = text(techIdInput, 40)
    if (techId === OWNER_TECH_ID) throw new HttpError(400, 'The owner technician stays on the list.')
    return this.update((data) => {
      const tech = must(data.techs.find((entry) => entry.id === techId), 'Technician not found.')
      const jobs = data.jobs.filter((job) => job.techId === techId).length
      const payouts = data.payouts.filter((row) => row.techId === techId).length
        + (data.payoutWeeks ?? []).filter((row) => row.techId === techId).length
        + data.cashHandoffs.filter((row) => row.techId === techId).length
      if (jobs > 0 || payouts > 0) throw new HttpError(400, 'Only a technician with no jobs and no payouts can be deleted.')
      if (data.estimates.some((estimate) => estimate.techId === techId) || data.timeEntries.some((entry) => entry.techId === techId)) {
        throw new HttpError(400, 'This technician still has estimates or time entries.')
      }
      if (data.googleAllowlist.some((entry) => entry.active && entry.techId === techId)) {
        throw new HttpError(400, 'Remove the allowed user before deleting this technician.')
      }
      data.techs = data.techs.filter((entry) => entry.id !== techId)
      for (const entry of data.googleAllowlist) if (entry.techId === techId) entry.techId = null
      for (const user of data.users) if (user.techId === techId) user.techId = null
      audit(data, 'user_change', `Technician ${tech.name} deleted.`)
      return { techId, deleted: true }
    })
  }

  async mergeTechs(fromInput: string, toInput: string) {
    ownerOnly()
    const fromTechId = text(fromInput, 40)
    const toTechId = text(toInput, 40)
    if (!fromTechId || !toTechId || fromTechId === toTechId) throw new HttpError(400, 'Pick two different technician records.')
    if (fromTechId === OWNER_TECH_ID) throw new HttpError(400, 'The owner technician stays on the list.')
    return this.update((data) => {
      const from = must(data.techs.find((entry) => entry.id === fromTechId), 'Technician not found.')
      const to = must(data.techs.find((entry) => entry.id === toTechId), 'Pick the technician to keep.')
      let moved = 0
      for (const job of data.jobs) {
        if (job.techId === fromTechId) {
          job.techId = toTechId
          moved += 1
        }
      }
      for (const estimate of data.estimates) if (estimate.techId === fromTechId) estimate.techId = toTechId
      for (const payout of data.payouts) if (payout.techId === fromTechId) payout.techId = toTechId
      for (const handoff of data.cashHandoffs) if (handoff.techId === fromTechId) handoff.techId = toTechId
      for (const entry of data.timeEntries) if (entry.techId === fromTechId) entry.techId = toTechId
      for (const week of data.payoutWeeks ?? []) if (week.techId === fromTechId) week.techId = toTechId
      for (const user of data.users) if (user.techId === fromTechId) user.techId = toTechId
      for (const entry of data.googleAllowlist) if (entry.techId === fromTechId) entry.techId = toTechId
      from.active = false
      to.active = true
      audit(data, 'user_change', `Merged ${from.name} into ${to.name} and moved ${moved} jobs.`)
      return { fromTechId, toTechId, moved }
    })
  }

  async saveProblemReport(input: { message?: string; page?: string; appVersion?: string; clientErrors?: ClientErrorNote[] }) {
    const viewer = currentViewer()
    if (!viewer && authPlan().mode !== 'demo') throw new AccessError(401, 'Sign in is required.')
    const message = text(input.message, 1000)
    if (!message) throw new HttpError(400, 'Describe the problem.')
    const page = text(input.page, 200) || '/'
    const appVersion = text(input.appVersion, 40) || APP_VERSION
    const clientErrors = Array.isArray(input.clientErrors) ? input.clientErrors.slice(-20).map((row) => ({
      at: text(row?.at, 40) || new Date().toISOString(),
      message: text(row?.message, 300),
      page: text(row?.page, 200),
    })).filter((row) => row.message) : []
    return this.update((data) => {
      if (!Array.isArray(data.problemReports)) data.problemReports = []
      const report: ProblemReport = {
        id: uid('prob'),
        at: new Date().toISOString(),
        message,
        userName: viewer?.name || 'Sample demo',
        role: viewer?.role || 'demo',
        userId: viewer?.userId ?? null,
        page,
        appVersion,
        clientErrors,
      }
      data.problemReports.push(report)
      if (data.problemReports.length > 200) data.problemReports = data.problemReports.slice(-200)
      return { id: report.id, saved: true }
    })
  }

  async listProblemReports() {
    ownerOnly()
    return this.read((data) => clone([...(data.problemReports ?? [])].reverse()))
  }

  async recordClientError(input: { message?: string; stack?: string; page?: string }) {
    const message = text(input.message, 500)
    if (!message) return { saved: false }
    await this.appendError({
      source: 'client',
      message,
      stack: text(input.stack, 2000),
      page: text(input.page, 200),
    })
    return { saved: true }
  }

  async recordServerError(error: unknown, page: string) {
    const message = error instanceof Error ? error.message : String(error)
    const stack = error instanceof Error ? (error.stack ?? '') : ''
    await this.appendError({ source: 'server', message: message.slice(0, 500), stack: stack.slice(0, 2000), page: page.slice(0, 200) })
  }

  async listErrorLog() {
    ownerOnly()
    return this.read((data) => clone([...(data.errorLog ?? [])].reverse()))
  }

  private async appendError(input: { source: 'client' | 'server'; message: string; stack: string; page: string }) {
    const viewer = currentViewer()
    await this.update((data) => {
      if (!Array.isArray(data.errorLog)) data.errorLog = []
      const entry: ErrorLogEntry = {
        id: uid('err'),
        at: new Date().toISOString(),
        source: input.source,
        message: input.message,
        stack: input.stack,
        page: input.page,
        userName: viewer?.name || '',
        role: viewer?.role || '',
      }
      data.errorLog.push(entry)
      if (data.errorLog.length > 200) data.errorLog = data.errorLog.slice(-200)
    })
  }

  googleStart(redirectUri: string, state: string) {
    const plan = authPlan()
    if (plan.mode !== 'google' || !plan.ready) throw new AccessError(503, 'Google sign-in is not turned on.')
    return { url: googleStartUrl({ clientId: process.env.GOOGLE_CLIENT_ID!.trim(), redirectUri, state }) }
  }

  async finishGoogle(code: string, redirectUri: string, fetchImpl: typeof fetch = globalThis.fetch) {
    if (authPlan().mode !== 'google') throw new AccessError(503, 'Google sign-in is not turned on.')
    if (!authPlan().ready) throw new AccessError(503, `Sign-in is not ready. Still needed: ${authPlan().missing.join(', ')}.`)
    await this.ensureAllowedUsers(fetchImpl)
    const profile = await finishGoogleLogin(code, redirectUri, process.env, fetchImpl)
    const refused = await this.update((data) => {
      const allowed = data.googleAllowlist.find((row) => row.email === profile.email && row.active)
      if (allowed || ownerGoogleEmails().includes(profile.email)) return false
      const dispatcherEmail = dispatcherGoogleEmail()
      if (dispatcherEmail && profile.email === dispatcherEmail) return false
      if (!Array.isArray(data.auditLog)) data.auditLog = []
      data.auditLog.push({
        id: uid('aud'),
        at: new Date().toISOString(),
        actor: profile.email,
        role: 'signed-out',
        action: 'sign_in_refused',
        detail: `${profile.email} is not on the allowed list.`,
        userId: null,
      })
      return true
    })
    if (refused) throw new AccessError(403, NOT_SET_UP, profile.email)
    return this.update((data) => {
      let entry = data.googleAllowlist.find((row) => row.email === profile.email && row.active)
      if (!entry && ownerGoogleEmails().includes(profile.email)) {
        entry = {
          id: uid('gacc'),
          email: profile.email,
          role: 'owner',
          techId: data.techs.some((tech) => tech.id === OWNER_TECH_ID) ? OWNER_TECH_ID : null,
          name: profile.name || 'Mr. Crowder',
          active: true,
        }
        data.googleAllowlist.push(entry)
      }
      const dispatcherEmail = dispatcherGoogleEmail()
      if (!entry && dispatcherEmail && profile.email === dispatcherEmail) {
        entry = {
          id: uid('gacc'),
          email: profile.email,
          role: 'dispatcher',
          techId: null,
          name: 'Naomi',
          active: true,
        }
        data.googleAllowlist.push(entry)
      }
      if (!entry) throw new AccessError(403, NOT_SET_UP)
      let user = data.users.find((row) => row.username === profile.email)
      if (!user) {
        user = {
          id: uid('user'),
          username: profile.email,
          name: entry.role === 'technician' ? entry.name : (entry.name || profile.name || entry.email),
          role: entry.role,
          techId: entry.techId,
          passwordHash: '',
          passwordSalt: '',
          active: true,
          nameConfirmed: entry.role !== 'technician',
        }
        data.users.push(user)
      } else {
        user.role = entry.role
        user.techId = entry.techId
        user.active = true
      }
      const needsName = user.role === 'technician' && user.nameConfirmed !== true
      const secret = process.env.SESSION_SECRET?.trim() ?? ''
      const token = signGoogleSession(profile.email, user.role, secret)
      return {
        token,
        needsName,
        viewer: { role: user.role, techId: user.techId ?? '', name: user.name, userId: user.id },
      }
    })
  }

  async saveOwnName(name: string) {
    const viewer = currentViewer()
    if (!viewer?.userId) throw new AccessError(401, 'Sign in is required.')
    const fullName = text(name, 80)
    if (fullName.split(/\s+/).length < 2) throw new HttpError(400, 'Enter your full name.')
    return this.update((data) => {
      const user = must(data.users.find((entry) => entry.id === viewer.userId), 'Login not found.')
      user.name = fullName
      user.nameConfirmed = true
      const allow = data.googleAllowlist.find((entry) => entry.email === user.username)
      if (allow) allow.name = fullName
      if (user.techId) {
        const tech = data.techs.find((entry) => entry.id === user.techId)
        if (tech) tech.name = fullName
      }
      return { name: fullName }
    }).then(async (saved) => {
      await this.persistAllowedUsers()
      return saved
    })
  }

  async syncHighLevel(fetchImpl: typeof fetch = globalThis.fetch) {
    officeOnly()
    return this.update(async (data) => {
      const writes = outboundPlan(data)
      const now = new Date().toISOString()
      data.syncPlan = writes.map((write) => ({
        id: uid('sync'),
        direction: 'out' as const,
        kind: write.kind,
        summary: `${write.method} ${write.kind} ${write.localId}. ${write.body.dnd ? 'Mister Brush, do not disturb. ' : ''}No customer message.`,
        wouldSend: false as const,
        createdAt: now,
      }))
      if (!highlevelSendOn()) {
        return { mode: 'dry_run' as const, writes: data.syncPlan.length, sent: 0 }
      }
      let sent = 0
      for (const write of outboundPlan(data)) {
        const kind = write.kind === 'tags' ? 'contact' : write.kind
        const linked = data.crmLinks.find((link) => link.kind === kind && link.localId === write.localId)
        if (linked && write.kind !== 'opportunity' && write.kind !== 'appointment') continue
        const saved = await sendWrites([write], process.env, fetchImpl)
        const row = saved[0]
        if (!row) continue
        sent += 1
        const existing = data.crmLinks.find((link) => link.kind === kind && link.localId === row.localId)
        if (existing) {
          existing.remoteId = row.remoteId
          existing.updatedAt = now
        } else {
          data.crmLinks.push({ kind: kind as StoreData['crmLinks'][number]['kind'], localId: row.localId, remoteId: row.remoteId, updatedAt: now })
        }
      }
      return { mode: 'sent' as const, writes: writes.length, sent }
    })
  }

  syncPreview() {
    officeOnly()
    return this.read((data) => outboundPlan(data).map((write) => {
      const shown = previewWrite(write)
      return {
        kind: shown.kind,
        localId: shown.localId,
        method: shown.method,
        url: shown.url,
        body: shown.body,
        wouldSend: false as const,
        wouldMessageCustomer: false as const,
      }
    }))
  }

  async receiveHighLevel(secret: string, body: Record<string, unknown>, trusted = false) {
    if (!trusted) {
      if (!process.env.HIGHLEVEL_WEBHOOK_SECRET?.trim()) throw new HttpError(503, 'HighLevel webhook is not configured.')
      if (!webhookSecretOk(secret)) throw new AccessError(401, 'HighLevel webhook secret did not match.')
    }
    const change = parseInbound(body)
    return this.update((data) => {
      if (data.processedWebhooks.includes(change.eventId)) return { ok: true as const, duplicate: true }
      data.processedWebhooks.push(change.eventId)
      const link = data.crmLinks.find((entry) => entry.remoteId === change.remoteId)
      if (change.kind === 'contact') {
        const customer = link ? data.customers.find((entry) => entry.id === link.localId) : data.customers.find((entry) => entry.name === change.name)
        if (customer) {
          const brushJob = data.jobs.some((job) => job.customerId === customer.id && isDnd(job))
          const brush = brushJob || Boolean(change.dnd || change.tags?.some((tag) => /mister brush|do-not-disturb/i.test(tag)))
          const incoming = Date.parse(change.updatedAt)
          const local = Date.parse(link?.updatedAt ?? '')
          if (link && Number.isFinite(local) && Number.isFinite(incoming) && incoming < local) {
            audit(data, 'crm_sync', `Kept the app contact for ${customer.name}. The HighLevel change was older. No customer message was sent.`)
          } else {
            if (change.name) customer.name = change.name
            if (change.phone && (!brush || !customer.phone)) customer.phone = change.phone
            if (!brush && change.email?.includes('@') && !change.email.toLowerCase().includes('enterprisescrowder')) customer.email = change.email
            if (brush && !customer.notes.includes('Mister Brush')) customer.notes = `${customer.notes} Mister Brush. Do not message.`.trim()
            audit(data, 'crm_sync', `HighLevel contact ${change.remoteId} applied with last-write-wins. No customer message was sent.`)
          }
        }
      }
      if (change.kind === 'appointment' && link) {
        const job = data.jobs.find((entry) => entry.id === link.localId)
        if (job && change.startTime) {
          const incoming = Date.parse(change.updatedAt)
          const local = Date.parse(job.updatedAt)
          if (!Number.isFinite(local) || incoming >= local) {
            job.start = change.startTime.slice(11, 16) || job.start
            job.date = change.startTime.slice(0, 10) || job.date
            job.updatedAt = change.updatedAt
            audit(data, 'crm_sync', `HighLevel appointment ${change.remoteId} won last-write-wins for job ${job.id}.`)
          } else {
            audit(data, 'crm_sync', `Kept the app appointment for job ${job.id}. The HighLevel change was older.`)
          }
        }
      }
      if (change.kind === 'opportunity' && link) {
        const job = data.jobs.find((entry) => entry.id === link.localId)
        if (job) {
          const incoming = Date.parse(change.updatedAt)
          const local = Date.parse(job.updatedAt)
          if (!Number.isFinite(local) || incoming >= local) {
            const stages = loadHighLevelConfig().stages
            if (change.stage === 'Completed' || change.stage === stages.jobCompleted.id || change.stage === stages.paid.id) job.status = 'completed'
            job.updatedAt = change.updatedAt
            audit(data, 'crm_sync', `HighLevel opportunity ${change.remoteId} won last-write-wins for job ${job.id}.`)
          } else {
            audit(data, 'crm_sync', `Kept the app opportunity for job ${job.id}. The HighLevel change was older.`)
          }
        }
      }
      if (!link && change.remoteId && change.kind === 'contact') {
        const localId = data.customers.find((entry) => entry.name === change.name)?.id
        if (localId) {
          data.crmLinks.push({
            kind: 'contact',
            localId,
            remoteId: change.remoteId,
            updatedAt: change.updatedAt,
          })
        }
      } else if (link) {
        const incoming = Date.parse(change.updatedAt)
        const local = Date.parse(link.updatedAt)
        if (!Number.isFinite(local) || incoming >= local) link.updatedAt = change.updatedAt
      }
      data.syncPlan.push({
        id: uid('sync'),
        direction: 'in',
        kind: change.kind,
        summary: `Inbound ${change.kind} ${change.remoteId}. No customer message.`,
        wouldSend: false,
        createdAt: new Date().toISOString(),
      })
      return { ok: true as const, duplicate: false }
    })
  }

  /**
   * Start a HighLevel pull unless one is already running, the office gap has not passed, or a 429 backoff is active.
   * A failed pull does not throw to the caller when `quiet` is set.
   */
  async pullHighLevelIfDue(
    reason: string,
    options: { minGapMs?: number; quiet?: boolean; fetchImpl?: typeof fetch } = {},
  ) {
    if (!highlevelImportOn()) return { ran: false as const, reason: 'off' as const }
    if (this.pullInFlight) {
      await this.pullInFlight.catch(() => undefined)
      return { ran: false as const, reason: 'in-flight' as const }
    }
    const now = Date.now()
    if (now < this.pullBackoffUntil) return { ran: false as const, reason: 'backoff' as const }
    const minGap = options.minGapMs ?? 0
    if (minGap > 0 && this.lastPullAt > 0 && now - this.lastPullAt < minGap) {
      return { ran: false as const, reason: 'throttled' as const }
    }
    const task = this.importHighLevel(options.fetchImpl ?? globalThis.fetch)
      .then((result) => {
        this.lastPullAt = Date.now()
        bootLog(reason, { status: 'ok', created: result.created, updated: result.updated, mode: result.mode })
        return result
      })
      .catch((error: unknown) => {
        this.lastPullAt = Date.now()
        const limited = bootErrorStatus(error) === 429
        if (limited) this.pullBackoffUntil = Date.now() + pullBackoffMs()
        if (limited && options.quiet) {
          bootLog(reason, { status: 'backoff', statusCode: 429, message: bootErrorMessage(error) })
          this.scheduleQuietPullRetry(reason, options.fetchImpl)
        } else {
          bootLog(reason, { status: 'error', statusCode: bootErrorStatus(error), message: bootErrorMessage(error) })
        }
        throw error
      })
      .finally(() => {
        if (this.pullInFlight === task) this.pullInFlight = null
      })
    this.pullInFlight = task
    try {
      const result = await task
      return { ran: true as const, reason: 'pulled' as const, ...result }
    } catch (error) {
      if (options.quiet) return { ran: false as const, reason: 'error' as const }
      throw error
    }
  }

  private scheduleQuietPullRetry(reason: string, fetchImpl?: typeof fetch) {
    if (this.pullRetryTimer) return
    const waitMs = Math.max(0, this.pullBackoffUntil - Date.now())
    this.pullRetryTimer = setTimeout(() => {
      this.pullRetryTimer = null
      void this.pullHighLevelIfDue(`${reason}-retry`, { quiet: true, fetchImpl }).catch(() => undefined)
    }, waitMs)
    this.pullRetryTimer.unref?.()
  }

  async pullHighLevelForOffice(fetchImpl: typeof fetch = globalThis.fetch) {
    return this.pullHighLevelIfDue('office-pull', { minGapMs: OFFICE_PULL_MIN_GAP_MS, quiet: true, fetchImpl })
  }

  async importHighLevel(fetchImpl: typeof fetch = globalThis.fetch) {
    if (!highlevelImportOn()) return { mode: 'off' as const, created: 0, updated: 0, cancelled: 0 }
    const pulled = await fetchUpcomingAppointments(process.env, fetchImpl)
    // Slow outside reads (HighLevel contacts/notes/appointments, Stripe search) run on a copy first,
    // so the database lock is only held for the quick local apply. Holding it during those reads
    // froze every step button for up to a minute every two minutes.
    const cache = new FetchCache(fetchImpl)
    const applyPull = async (data: StoreData, reads: typeof fetch) => {
      const beforePull = JSON.stringify(data)
      const result = applyImportedAppointments(data, pulled.events, pulled.contacts, new Date(), process.env, { opportunities: pulled.opportunities })
      if (!sampleDataOn()) {
        const missing = await reconcileMissingWindowAppointments(data, pulledAppointmentIds(pulled.events), process.env, reads)
        result.updated += missing.updated
        result.cancelled += missing.cancelled
        await loadCrmState(data, process.env, reads)
        restoreImportedCompletions(data)
        await rebuildPaymentsFromStripe(data, process.env, reads)
      }
      return { beforePull, result }
    }
    const loadOutsideReads = async () => {
      if (sampleDataOn()) return
      const scratch = await this.read((data) => clone(data))
      await applyPull(scratch, cache.recording())
    }
    await loadOutsideReads()
    this.importing = true
    let imported: { mode: 'imported'; created: number; updated: number; cancelled: number }
    const applyLocked = async (data: StoreData) => {
        const { beforePull, result } = await applyPull(data, sampleDataOn() ? fetchImpl : cache.replaying())
        if (result.created > 0 || result.updated > 0 || result.cancelled > 0 || JSON.stringify(data) !== beforePull) {
          data.syncPlan.push({
            id: uid('sync'),
            direction: 'in',
            kind: 'pull',
            summary: `Imported ${result.created} HighLevel appointments. Read only. Nothing was written back.`,
            wouldSend: false,
            createdAt: new Date().toISOString(),
          })
        }
        return { mode: 'imported' as const, ...result }
    }
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          imported = await this.update(applyLocked)
          break
        } catch (error) {
          // The saved data gained something the copy did not have. Load it outside the lock and try again.
          if (!(error instanceof OutsideReadMissing) || attempt >= 2) throw error
          await loadOutsideReads()
        }
      }
    } finally {
      this.importing = false
    }
    await this.backfillJobNumbers()
    await this.backfillPaidJobs()
    await this.backfillImportedCompletions()
    void this.backfillCustomerLocations()
    return imported
  }

  async syncCrmNow(fetchImpl: typeof fetch = globalThis.fetch) {
    officeOnly()
    while (this.pullInFlight) await this.pullInFlight.catch(() => undefined)
    const task = this.importHighLevel(fetchImpl)
      .then((result) => {
        this.lastPullAt = Date.now()
        return result
      })
      .catch((error: unknown) => {
        this.lastPullAt = Date.now()
        if (bootErrorStatus(error) === 429) this.pullBackoffUntil = Date.now() + pullBackoffMs()
        throw error
      })
      .finally(() => {
        if (this.pullInFlight === task) this.pullInFlight = null
      })
    this.pullInFlight = task
    return task
  }

  async importHighLevelHistory(fetchImpl: typeof fetch = globalThis.fetch) {
    officeOnly()
    if (!highlevelImportOn()) {
      return { mode: 'off' as const, created: 0, updated: 0, cancelled: 0, paid: 0, unknown: 0, invoicesReadable: false, customers: 0 }
    }
    const pulled = await fetchHistoryAppointments(process.env, fetchImpl)
    const invoices = await fetchPaidInvoices(process.env, fetchImpl)
    const beforeCustomers = this.data.customers.length
    this.importing = true
    let imported: {
      mode: 'imported'
      created: number
      updated: number
      cancelled: number
      paid: number
      unknown: number
      invoicesReadable: boolean
      customers: number
    }
    try {
      imported = await this.update(async (data) => {
        const result = applyImportedAppointments(data, pulled.events, pulled.contacts, new Date(), process.env, { history: true })
        await loadCrmState(data, process.env, fetchImpl)
        restoreImportedCompletions(data)
        const paid = applyPaidInvoices(data, invoices.invoices)
        const unknown = markUnknownImportedPayments(data)
        data.syncPlan.push({
          id: uid('sync'),
          direction: 'in',
          kind: 'history',
          summary: `Imported CRM history. ${result.created} new jobs, ${result.updated} already linked, ${paid} paid from invoices, ${unknown} payment unknown. Read only.`,
          wouldSend: false,
          createdAt: new Date().toISOString(),
        })
        return {
          mode: 'imported' as const,
          created: result.created,
          updated: result.updated,
          cancelled: result.cancelled,
          paid,
          unknown,
          invoicesReadable: invoices.readable,
          customers: Math.max(0, data.customers.length - beforeCustomers),
        }
      })
    } finally {
      this.importing = false
    }
    await this.backfillJobNumbers()
    await this.backfillPaidJobs()
    await this.backfillImportedCompletions()
    void this.backfillCustomerLocations()
    return imported
  }

  async backfillJobNumbers() {
    if (!this.data.jobs.some((job) => !(typeof job.jobNumber === 'number' && job.jobNumber >= 1001))) return { changed: false }
    return this.update((data) => ({ changed: assignJobNumbers(data.jobs) }))
  }

  async renameOwnerTechIfNeeded() {
    if (!this.data.techs.some((tech) => tech.id === OWNER_TECH_ID && tech.name === 'Mr. Crowder')) return { changed: false }
    return this.update((data) => ({ changed: renameOwnerTech(data) }))
  }

  /** One startup pass: a started job that is already paid becomes completed. */
  async backfillPaidJobs() {
    const waiting = this.data.jobs.some((job) => job.status === 'started' && jobMoney(this.data, job).state === 'paid')
    if (!waiting) return { changed: false }
    return this.update(async (data) => {
      const changed = await backfillPaidStartedJobs(data)
      return { changed }
    })
  }

  /** On boot, move imported job dates onto the HighLevel day when they differ. Assignments stay. */
  async correctImportedJobDates(fetchImpl: typeof fetch = globalThis.fetch) {
    if (sampleDataOn()) {
      bootLog('correct-imported-dates', { status: 'skipped', reason: 'sample-data' })
      return { changed: 0, skipped: 'sample-data' as const }
    }
    if (!highlevelImportOn()) {
      bootLog('correct-imported-dates', { status: 'skipped', reason: 'highlevel-not-configured' })
      return { changed: 0, skipped: 'highlevel-not-configured' as const }
    }
    let events: { id?: string; startTime?: string | number }[] = []
    try {
      const pulled = await fetchHistoryEvents(process.env, fetchImpl)
      events = pulled.events
      bootLog('correct-imported-dates', { status: 'fetched', events: events.length, requests: pulled.requested.length })
    } catch (error) {
      const message = bootErrorMessage(error)
      const statusCode = bootErrorStatus(error)
      bootLog('correct-imported-dates', { status: 'error', statusCode, message })
      return { changed: 0, error: message, statusCode }
    }
    if (!importedJobDatesDiffer(this.data, events)) return { changed: 0, events: events.length }
    return this.update((data) => ({ changed: correctImportedJobDates(data, events), events: events.length }))
  }

  /** Past jobs that already have a completion time are put back to completed. Safe to run again. */
  async backfillImportedCompletions() {
    const today = nyDateISO()
    const waiting = this.data.jobs.some((job) => job.status !== 'cancelled' && job.status !== 'completed' && Boolean(job.completedAt) && job.date < today)
    if (!waiting) return { changed: false }
    return this.update((data) => ({ changed: restoreImportedCompletions(data, today) > 0 }))
  }

  async previewDocument(jobId: string, kind: 'invoice' | 'estimate', estimateId = '') {
    // Read any missing remote signature before taking the database lock.
    if (kind === 'invoice') {
      const snapshot = await this.read((data) => {
        const job = data.jobs.find((entry) => entry.id === jobId)
        if (!job) return null
        ownJob(data, job.id)
        const estimate = estimateId ? data.estimates.find((entry) => entry.id === estimateId) : data.estimates.find((entry) => entry.jobId === job.id)
        return clone({ jobs: [job], customers: data.customers.filter((entry) => entry.id === job.customerId), estimates: estimate ? [estimate] : [] })
      })
      if (snapshot) {
        try {
          await resolveInvoiceSignature(snapshot as unknown as StoreData, snapshot.jobs[0], snapshot.estimates[0])
        } catch {
          // The invoice still renders with what the app has saved.
        }
      }
    }
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      ownJob(data, job.id)
      if (kind === 'estimate') syncDraftEstimate(data, job)
      const estimate = estimateId ? must(data.estimates.find((entry) => entry.id === estimateId), 'Estimate not found.') : data.estimates.find((entry) => entry.jobId === job.id)
      if (kind === 'estimate' && !estimate) throw new HttpError(400, 'Save the estimate before sending it.')
      const built = await buildJobDocument(data, job, kind, estimate)
      const customer = data.customers.find((entry) => entry.id === job.customerId)
      const prior = (data.documentSends ?? []).filter((row) => row.jobId === job.id && row.kind === kind)
      return {
        fileName: built.fileName,
        pdfBase64: built.pdf.toString('base64'),
        labels: built.labels,
        document: built.document,
        message: kind === 'estimate'
          ? (job.estimateSignUrl
            ? `Hi ${customer?.name.split(/\s+/)[0] || 'there'}, here is your estimate from Express Air Solutions. Review the work, photos, and price, then sign here: ${job.estimateSignUrl} Questions? Call (470) 470-4078.`
            : 'Send creates the estimate on estimates.expressairsolutions.com and texts that signing link. The customer signs there, not on this app.')
          : fillDocumentMessage(data.settings.documentMessage || DEFAULT_DOCUMENT_MESSAGE, customer?.name || 'there', kind),
        signUrl: kind === 'estimate' ? job.estimateSignUrl : '',
        dnd: isDnd(job) || Boolean(customer?.notes.includes('Mister Brush')),
        prior,
        sendArmed: !sampleDataOn() && highlevelSendOn(),
      }
    })
  }

  async refreshEstimateSignature(jobId: string, fetchImpl: typeof fetch = globalThis.fetch) {
    // Read the signing site before taking the lock, so a slow estimates site cannot hold up step buttons.
    const token = await this.read((data) => {
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      ownJob(data, job.id)
      return job.estimateSignToken
    })
    let remote: Awaited<ReturnType<typeof readRemoteEstimate>> | null = null
    let signatureDataUrl = ''
    if (token) {
      remote = await readRemoteEstimate(token, process.env, fetchImpl)
      if (remote.status === 'approved') signatureDataUrl = await readRemoteSignature(token, remote, process.env, fetchImpl).catch(() => '')
    }
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      ownJob(data, job.id)
      if (!job.estimateSignToken || !remote || job.estimateSignToken !== token) return { signed: signedJob(job, data), status: job.estimateRemoteStatus }
      job.estimateRemoteStatus = remote.status
      if (remote.status === 'approved') {
        await storeRemoteSignature(data, job, {
          signerName: remote.signerName,
          signedAt: remote.signedAt,
          signerIp: remote.signerIp,
          signatureDataUrl,
        })
      }
      return { signed: signedJob(job, data), status: job.estimateRemoteStatus, signUrl: job.estimateSignUrl }
    })
  }

  /** Arms the automatic pay link once. Signatures already present are recorded as baseline and never sent. */
  async armAutoPayLinks(nowMs: number = Date.now()) {
    return this.update((data) => {
      if (data.autoPayLink?.since) return { armed: false, since: data.autoPayLink.since }
      if (!data.autoPayLink) data.autoPayLink = {}
      const since = new Date(nowMs).toISOString()
      data.autoPayLink.since = since
      const records = autoPayRecords(data)
      let baseline = 0
      for (const job of data.jobs ?? []) {
        if (!jobSignedForAutoPay(job)) continue
        const keys = autoPayKeysForJob(job)
        if (keys.some((key) => records[key])) continue
        const record: AutoPayLinkRecord = { key: keys[0], jobId: job.id, estimateNumber: job.estimateRemoteNumber || '', status: 'baseline', detail: 'Already signed when the automatic pay link was turned on.', claimedAt: since, finishedAt: since }
        for (const key of keys) records[key] = record
        baseline++
      }
      return { armed: true, since, baseline }
    })
  }

  private autoPayRunning: Promise<unknown> | null = null

  /** Sends the claimed automatic pay links, one per estimate. */
  async processAutoPayLinks(fetchImpl: typeof fetch = globalThis.fetch) {
    if (this.autoPayRunning) {
      await this.autoPayRunning.catch(() => undefined)
    }
    const run = this.processAutoPayLinksNow(fetchImpl)
    this.autoPayRunning = run
    try {
      return await run
    } finally {
      if (this.autoPayRunning === run) this.autoPayRunning = null
    }
  }

  private async processAutoPayLinksNow(fetchImpl: typeof fetch) {
    const results: { jobId: string; status: string; detail: string }[] = []
    for (let guard = 0; guard < 20; guard++) {
      const claimed = await this.update((data) => {
        const records = data.autoPayLink?.records ?? {}
        const seen = new Set<AutoPayLinkRecord>()
        for (const record of Object.values(records)) {
          if (record.status !== 'claimed' || record.finishedAt || seen.has(record)) continue
          seen.add(record)
          // Mark as in progress before sending so a concurrent run cannot pick it up.
          record.finishedAt = 'sending'
          record.attempts = (record.attempts ?? 0) + 1
          return { ...record }
        }
        return null
      })
      if (!claimed) break
      const outcome = await this.deliverAutoPayLink(claimed.jobId, fetchImpl)
      results.push({ jobId: claimed.jobId, ...outcome })
      await this.update((data) => {
        const records = data.autoPayLink?.records ?? {}
        const live = records[claimed.key]
        if (!live) return
        live.status = outcome.status
        live.detail = outcome.detail
        live.finishedAt = new Date().toISOString()
        live.texted = outcome.texted
        live.emailed = outcome.emailed
        if (outcome.dndRestored !== undefined) live.dndRestored = outcome.dndRestored
        data.activity.push({ id: uid('act'), jobId: claimed.jobId, text: outcome.status === 'sent' ? `Automatic ${outcome.detail.charAt(0).toLowerCase()}${outcome.detail.slice(1)}` : `Automatic pay link after signing not sent. ${outcome.detail}`, createdAt: live.finishedAt })
        if (outcome.dndRestored === false) {
          data.activity.push({ id: uid('act'), jobId: claimed.jobId, text: 'Office: DND or tags on this contact could not be restored after the automatic pay link. Check HighLevel.', createdAt: live.finishedAt })
        }
      })
    }
    return results
  }

  private async deliverAutoPayLink(jobId: string, fetchImpl: typeof fetch): Promise<{ status: 'sent' | 'skipped' | 'failed'; detail: string; texted: boolean; emailed: boolean; dndRestored?: boolean }> {
    const skip = (detail: string) => ({ status: 'skipped' as const, detail, texted: false, emailed: false })
    const prep = await this.update((data) => {
      const job = data.jobs.find((entry) => entry.id === jobId)
      if (!job) return { error: 'Job not found.' }
      if (job.status === 'cancelled') return { error: 'The job is cancelled.' }
      if (!jobSignedForAutoPay(job) && !signedJob(job, data)) return { error: 'The estimate is not signed.' }
      if (pendingChangeOrder(data, job.id)) return { error: 'A change order is waiting for a signature.' }
      const balance = jobMoney(data, job).balance
      if (balance <= 0) return { error: 'Already paid, so no pay link is needed.' }
      // Make sure the pay page shows the estimate as signed, so the customer is never asked to sign twice.
      if (!signedJob(job, data)) {
        job.estimateRemoteStatus = 'approved'
        if (!job.paySignedAt) job.paySignedAt = job.remoteSignedAt || new Date().toISOString()
        if (!job.paySignName) job.paySignName = 'Signed'
      }
      let link = data.links.find((entry) => entry.jobId === job.id)
      if (!link) {
        link = { token: uid('pay'), jobId: job.id, amount: balance, createdAt: new Date().toISOString(), sentVia: null, sentAt: null }
        data.links.push(link)
      } else {
        link.amount = balance
      }
      const customer = data.customers.find((entry) => entry.id === job.customerId)
      const contactId = data.crmLinks?.find((entry) => entry.kind === 'contact' && entry.localId === job.customerId)?.remoteId ?? ''
      return { error: '', token: link.token, customerName: customer?.name ?? '', phone: customer?.phone?.trim() ?? '', email: customer?.email?.trim() ?? '', contactId }
    })
    if (prep.error || !prep.token) return skip(prep.error || 'Could not prepare the pay link.')
    const url = `${autoPayOrigin()}/pay/${prep.token}`
    try {
      const result = await sendSignedPayLink({
        jobId,
        customerName: prep.customerName ?? '',
        contactId: prep.contactId ?? '',
        phone: prep.phone ?? '',
        email: prep.email ?? '',
        url,
        fetchImpl: timedFetch(fetchImpl, 30_000),
      })
      if (result.status === 'sent') {
        await this.update((data) => {
          const link = data.links.find((entry) => entry.token === prep.token)
          if (link) {
            link.sentVia = result.texted ? 'sms' : 'email'
            link.sentAt = new Date().toISOString()
          }
        })
      }
      return { status: result.status, detail: result.detail, texted: result.texted, emailed: result.emailed, dndRestored: result.dndRestored }
    } catch (error) {
      return { status: 'failed', detail: `The pay link could not be sent: ${error instanceof Error ? error.message : 'unknown error'}`, texted: false, emailed: false }
    }
  }

  /**
   * Finds estimates signed on the estimates site that belong to no worker-app job (for example future-work
   * estimates like Gardners EAS-20261229-004), creates a hidden pay-only record, and queues the pay link.
   */
  async checkSignedEstimatesWithoutJob(fetchImpl: typeof fetch = globalThis.fetch) {
    if (!estimatesConfigured()) return { checked: 0, created: 0 }
    await this.armAutoPayLinks()
    let list: Awaited<ReturnType<typeof listRemoteEstimates>>
    try {
      list = await listRemoteEstimates(process.env, timedFetch(fetchImpl, 15_000))
    } catch {
      return { checked: 0, created: 0 }
    }
    const since = await this.read((data) => data.autoPayLink?.since ?? '')
    const sinceMs = Date.parse(since)
    const candidates = await this.read((data) => {
      const seen = data.autoPayLink?.seenRemote ?? {}
      return list.filter((item) => item.status === 'approved' && item.token && !seen[item.token])
        .filter((item) => {
          const signedMs = item.signedAt ? Date.parse(item.signedAt) : Number.NaN
          return !Number.isFinite(signedMs) || !Number.isFinite(sinceMs) || signedMs >= sinceMs - 60_000
        })
        .filter((item) => !remoteEstimateHasJob(data, item.token, item.number))
        .slice(0, 10)
    })
    // Estimates signed before the cutoff are settled without doing anything.
    await this.update((data) => {
      if (!data.autoPayLink) data.autoPayLink = {}
      if (!data.autoPayLink.seenRemote) data.autoPayLink.seenRemote = {}
      for (const item of list) {
        if (item.status !== 'approved' || !item.token || data.autoPayLink.seenRemote[item.token]) continue
        const signedMs = item.signedAt ? Date.parse(item.signedAt) : Number.NaN
        if (Number.isFinite(signedMs) && Number.isFinite(sinceMs) && signedMs < sinceMs - 60_000) data.autoPayLink.seenRemote[item.token] = 'before-start'
        else if (remoteEstimateHasJob(data, item.token, item.number)) data.autoPayLink.seenRemote[item.token] = 'has-job'
      }
    })
    let created = 0
    for (const item of candidates) {
      const result = await this.handleSignedEstimateWithoutJob({ token: item.token, estimateNumber: item.number }, fetchImpl).catch(() => ({ created: false }))
      if (result.created) created++
    }
    return { checked: candidates.length, created }
  }

  async handleSignedEstimateWithoutJob(input: { token?: string; estimateNumber?: string; contactId?: string; signerName?: string; signedAt?: string }, fetchImpl: typeof fetch = globalThis.fetch) {
    await this.armAutoPayLinks()
    let token = input.token?.trim() ?? ''
    const estimateNumber = input.estimateNumber?.trim() ?? ''
    if (!token && estimateNumber) {
      const list = await listRemoteEstimates(process.env, timedFetch(fetchImpl, 15_000)).catch(() => [])
      token = list.find((item) => item.number === estimateNumber)?.token ?? ''
    }
    if (!token) return { created: false, reason: 'No signing token.' }
    const bounded = timedFetch(fetchImpl, 15_000)
    const details = await readRemoteEstimateDetails(token, process.env, bounded)
    if (details.status !== 'approved') return { created: false, reason: 'Not signed.' }
    const contactId = details.contactId || input.contactId?.trim() || ''
    const contact = contactId ? await readCrmContact(contactId, process.env, bounded).catch(() => null) : null
    const signatureDataUrl = await readRemoteSignature(token, details, process.env, bounded).catch(() => '')
    const number = details.number || estimateNumber
    return this.update((data) => {
      if (!data.autoPayLink) data.autoPayLink = {}
      if (!data.autoPayLink.seenRemote) data.autoPayLink.seenRemote = {}
      const settle = (reason: string) => {
        data.autoPayLink!.seenRemote![token] = reason
        return { created: false, reason }
      }
      if (supersededEstimateLink(data, token, number)) return settle('superseded')
      if (remoteEstimateHasJob(data, token, number)) return settle('has-job')
      const sinceMs = Date.parse(data.autoPayLink.since ?? '')
      const signedAt = details.signedAt || input.signedAt || ''
      const signedMs = Date.parse(signedAt)
      if (Number.isFinite(signedMs) && Number.isFinite(sinceMs) && signedMs < sinceMs) return settle('before-start')
      if (data.autoPayLink.seenRemote[token] && data.jobs.some((job) => job.payOnly && job.estimateSignToken === token)) return settle('already-created')
      const contactJobs = contactId
        ? data.jobs.filter((job) => !job.payOnly && data.crmLinks?.some((link) => link.kind === 'contact' && link.remoteId === contactId && link.localId === job.customerId))
        : []
      // An older link that was replaced by a newer one on an open job must not create a second pay record.
      if (contactJobs.some((job) => job.status !== 'completed' && job.status !== 'cancelled' && Boolean(job.estimateSignToken || job.estimateRemoteNumber))) return settle('contact-has-open-estimate')
      const attach = contactJobs.filter((job) => job.status !== 'completed' && job.status !== 'cancelled' && !job.estimateSignToken && !job.estimateRemoteNumber)
      if (attach.length === 1) {
        const job = attach[0]
        job.estimateSignToken = token
        job.estimateRemoteNumber = number
        job.estimateRemoteId = details.id
        job.estimateRemoteStatus = 'approved'
        return settle('matched-open-job')
      }
      const misterBrush = Boolean(contact && (contact.tags.some((tag) => tag.trim().toLowerCase() === 'mister brush') || contact.dnd || contactJobs.some((job) => job.source === 'mister_brush')))
      const job = createPayOnlyJob(data, { token, number, remoteId: details.id, details, contactId, signedAt: signedAt || new Date().toISOString(), signerName: details.signerName || input.signerName || '', signatureDataUrl, misterBrush })
      data.autoPayLink.seenRemote[token] = 'pay-only'
      return { created: true, jobId: job.id, reason: 'pay-only' }
    }).then(async (result) => {
      if (result.reason === 'matched-open-job') {
        // Store the signature on the matched job through the normal path, which also queues the pay link.
        const jobId = await this.read((data) => data.jobs.find((job) => job.estimateSignToken === token)?.id ?? '')
        if (jobId) await this.applySignedEstimate({ token, estimateNumber: number, signerName: details.signerName, signedAt: details.signedAt ?? undefined, signatureDataUrl }, fetchImpl)
      }
      return result
    })
  }

  /** Checks the estimates site for jobs whose signing link exists (even if sending was blocked or done outside the app) and is not signed yet. */
  async checkPendingSignatures(fetchImpl: typeof fetch = globalThis.fetch, nowMs: number = Date.now()) {
    if (!estimatesConfigured()) return { checked: 0, signed: 0 }
    const cutoffMs = nowMs - 30 * 24 * 60 * 60 * 1000
    const tokenTimeMs = (job: Job): number => {
      if (job.estimateSignCreatedAt) {
        const parsed = Date.parse(job.estimateSignCreatedAt)
        if (Number.isFinite(parsed)) return parsed
      }
      const candidates = [
        job.updatedAt ? Date.parse(job.updatedAt) : Number.NaN,
        job.createdAt ? Date.parse(job.createdAt) : Number.NaN,
        job.date ? Date.parse(`${job.date}T12:00:00Z`) : Number.NaN,
      ].filter((value) => Number.isFinite(value))
      return candidates.length ? Math.max(...candidates) : 0
    }
    const pending = await this.read((data) => data.jobs
      .filter((job) => Boolean(job.estimateSignToken) && job.estimateRemoteStatus !== 'approved' && !job.remoteSignedAt && !(job.paySignedAt && job.paySignName))
      .filter((job) => job.status !== 'cancelled' && job.status !== 'completed')
      .map((job) => ({ id: job.id, token: job.estimateSignToken, sortMs: tokenTimeMs(job) }))
      .filter((item) => item.sortMs >= cutoffMs)
      .sort((a, b) => b.sortMs - a.sortMs)
      .slice(0, 15)
      .map(({ id, token }) => ({ id, token })))
    const found: { id: string; token: string; remote: Awaited<ReturnType<typeof readRemoteEstimate>>; signatureDataUrl: string }[] = []
    for (const item of pending) {
      try {
        const remote = await readRemoteEstimate(item.token, process.env, timedFetch(fetchImpl, 10_000))
        if (remote.status !== 'approved') continue
        const signatureDataUrl = await readRemoteSignature(item.token, remote, process.env, timedFetch(fetchImpl, 10_000)).catch(() => '')
        found.push({ id: item.id, token: item.token, remote, signatureDataUrl })
      } catch {
        // A slow or failed lookup is retried on the next check.
      }
    }
    if (!found.length) return { checked: pending.length, signed: 0 }
    const signed = await this.update(async (data) => {
      let stale = 0
      for (const item of found) {
        const job = data.jobs.find((entry) => entry.id === item.id)
        if (!job || job.remoteSignedAt) continue
        if (!job.estimateSignToken || job.estimateSignToken !== item.token) {
          stale++
          continue
        }
        job.estimateRemoteStatus = 'approved'
        await storeRemoteSignature(data, job, {
          signerName: item.remote.signerName,
          signedAt: item.remote.signedAt,
          signerIp: item.remote.signerIp,
          signatureDataUrl: item.signatureDataUrl,
        })
      }
      return found.length - stale
    })
    return { checked: pending.length, signed }
  }

  async applySignedEstimate(input: { contactId?: string; estimateNumber?: string; signerName?: string; signedAt?: string; token?: string; signerIp?: string; signatureDataUrl?: string }, fetchImpl: typeof fetch = globalThis.fetch) {
    const token = input.token?.trim() ?? ''
    const estimateNumber = input.estimateNumber?.trim() ?? ''
    const contactId = input.contactId?.trim() ?? ''
    const match = await this.read((data) => {
      const current = data.jobs.find((entry) => (token && entry.estimateSignToken === token)
        || (!token && estimateNumber && entry.estimateRemoteNumber === estimateNumber))
      if (!current && supersededEstimateLink(data, token, estimateNumber)) return { ignored: true as const }
      const byToken = token ? data.jobs.find((entry) => entry.estimateSignToken === token) : undefined
      const byNumber = !byToken && estimateNumber ? data.jobs.find((entry) => entry.estimateRemoteNumber === estimateNumber) : undefined
      const byContact = !byToken && !byNumber && contactId
        ? (() => {
            const matches = data.jobs.filter((entry) => data.crmLinks?.some((link) => link.kind === 'contact' && link.remoteId === contactId && link.localId === entry.customerId))
            return matches.find((entry) => Boolean(entry.estimateSignToken) && entry.estimateRemoteStatus !== 'approved' && !entry.remoteSignedAt) ?? matches[0]
          })()
        : undefined
      // Contact fallback only when the signed estimate is not a different estimate from the one on that job.
      const contactJobOk = byContact && byContact.status !== 'completed' && byContact.status !== 'cancelled' && !((token && byContact.estimateSignToken && byContact.estimateSignToken !== token)
        || (estimateNumber && byContact.estimateRemoteNumber && byContact.estimateRemoteNumber !== estimateNumber))
      const job = byToken ?? byNumber ?? (contactJobOk ? byContact : undefined)
      if (!job) return { ignored: false as const, noJob: true as const }
      return { ignored: false as const, jobId: job.id, token: job.estimateSignToken || token, currentToken: job.estimateSignToken || '' }
    })
    if (match.ignored) return { signed: false, ignored: true }
    if ('noJob' in match) {
      const handled = await this.handleSignedEstimateWithoutJob({ token, estimateNumber, contactId, signerName: input.signerName, signedAt: input.signedAt }, fetchImpl)
      return { signed: false, noJob: true, ...handled }
    }
    let signatureDataUrl = input.signatureDataUrl ?? ''
    let signerIp = input.signerIp ?? ''
    if (match.token && (!signatureDataUrl || !signerIp)) {
      const bounded = timedFetch(fetchImpl, 15_000)
      try {
        const remote = await readRemoteEstimate(match.token, process.env, bounded)
        signerIp = signerIp || remote.signerIp
        if (!signatureDataUrl) signatureDataUrl = await readRemoteSignature(match.token, remote, process.env, bounded)
      } catch (error) {
        console.info(`Estimate signature lookup failed for ${match.jobId}: ${error instanceof Error ? error.message : 'unknown error'}`)
      }
    }
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === match.jobId), 'Job not found.')
      const current = (token && job.estimateSignToken === token)
        || (!token && estimateNumber && job.estimateRemoteNumber === estimateNumber)
      if ((!current && supersededEstimateLink(data, token, estimateNumber))
          || ((job.estimateSignToken || '') !== match.currentToken && supersededEstimateLink(data, match.currentToken))) {
        return { signed: false, ignored: true }
      }
      job.estimateRemoteStatus = 'approved'
      await storeRemoteSignature(data, job, {
        signerName: input.signerName ?? '',
        signedAt: input.signedAt ?? null,
        signerIp,
        signatureDataUrl,
      })
      return { jobId: job.id, signed: true }
    })
  }

  async sendCustomerDocument(jobId: string, input: { kind?: string; estimateId?: string; message?: string; confirmSend?: string; resend?: boolean }) {
    const kind = input.kind === 'estimate' ? 'estimate' : input.kind === 'invoice' ? 'invoice' : null
    if (!kind) throw new HttpError(400, 'Choose an invoice or an estimate.')
    // Build the PDF, create the signing link, and text/email it on a copy, outside the database lock,
    // so a slow estimates site or HighLevel cannot freeze every other button in the app.
    const scratch = await this.read((data) => structuredClone(data))
    const job = must(scratch.jobs.find((entry) => entry.id === jobId), 'Job not found.')
    ownJob(scratch, job.id)
    const sentItemsKey = estimateItemsKey(job)
    const unpriced = unpricedCustomItem(job)
    if (unpriced) throw new HttpError(400, 'Set a price for ' + unpriced.name + ' before sending.')
    if (kind === 'estimate') syncDraftEstimate(scratch, job)
    const estimate = input.estimateId ? scratch.estimates.find((entry) => entry.id === input.estimateId) : scratch.estimates.find((entry) => entry.jobId === job.id)
    if (kind === 'estimate' && !estimate) throw new HttpError(400, 'Save the estimate before sending it.')
    const viewer = currentViewer()
    const sendsBefore = (scratch.documentSends ?? []).length
    let result: Awaited<ReturnType<typeof sendDocument>>
    try {
      result = await sendDocument({
        data: scratch,
        job,
        kind,
        estimate,
        message: text(input.message, 400) || scratch.settings.documentMessage || DEFAULT_DOCUMENT_MESSAGE,
        confirmSend: text(input.confirmSend, 8),
        resend: input.resend === true,
        env: process.env,
        fetchImpl: timedFetch(globalThis.fetch, 45_000),
        actor: viewer?.name || 'Technician',
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error'
      bootLog('document-send', { jobId, kind, status: 'error', message })
      await this.update((data) => {
        data.activity.push({ id: uid('act'), jobId, text: `Office: the ${kind} could not be sent (${message}). Nothing was sent. Try Send again.`, createdAt: new Date().toISOString() })
      }).catch(() => undefined)
      throw new HttpError(502, `The ${kind} could not be sent because an outside service did not answer. Nothing was sent. Try Send again.`)
    }
    const remote = kind === 'estimate' && job.estimateSignToken
      ? { token: job.estimateSignToken, url: job.estimateSignUrl, id: job.estimateRemoteId, number: job.estimateRemoteNumber, itemsKey: sentItemsKey }
      : null
    if (result.blocked) {
      // Keep a signing link that was created, so a retry reuses it instead of making a second estimate.
      if (remote) await this.saveEstimateLink(jobId, remote)
      throw new HttpError(400, result.blocked)
    }
    const sends = result.sends.length ? result.sends : (scratch.documentSends ?? []).slice(sendsBefore)
    return this.update((data) => {
      const live = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      if (remote && !live.estimateSignToken && discardStaleSentLink(data, live, remote)) {
        // The items changed while this estimate was being sent.
      } else if (remote && !live.estimateSignToken) {
        live.estimateSignToken = remote.token
        live.estimateSignCreatedAt = new Date().toISOString()
        live.estimateSignUrl = remote.url
        live.estimateRemoteId = remote.id
        live.estimateRemoteNumber = remote.number
      }
      if (kind === 'estimate') syncDraftEstimate(data, live)
      if (!Array.isArray(data.documentSends)) data.documentSends = []
      data.documentSends.push(...sends)
      const channels = sends.filter((row) => row.status !== 'failed').map((row) => row.channel === 'sms' ? 'text' : 'email')
      const failed = sends.filter((row) => row.status === 'failed')
      data.activity.push({
        id: uid('act'),
        jobId,
        text: channels.length
          ? `${kind === 'estimate' ? 'Estimate signing link' : 'Invoice'} sent by ${channels.join(' and ')}.${failed.length ? ' One channel failed.' : ''}`
          : `Office: the ${kind} was not sent by text or email.`,
        createdAt: new Date().toISOString(),
      })
      return { sends, signUrl: kind === 'estimate' ? live.estimateSignUrl : '' }
    })
  }

  private saveEstimateLink(jobId: string, remote: { token: string; url: string; id: string; number: string; itemsKey?: string }) {
    return this.update((data) => {
      const live = data.jobs.find((entry) => entry.id === jobId)
      if (!live || live.estimateSignToken) return
      if (discardStaleSentLink(data, live, remote)) return
      live.estimateSignToken = remote.token
      live.estimateSignCreatedAt = new Date().toISOString()
      live.estimateSignUrl = remote.url
      live.estimateRemoteId = remote.id
      live.estimateRemoteNumber = remote.number
    })
  }

  async reconcileHighLevel(fetchImpl: typeof fetch = globalThis.fetch) {
    officeOnly()
    if (highlevelImportOn() && !highlevelSendOn()) return this.importHighLevel(fetchImpl)
    if (!highlevelSendOn()) {
      return this.update((data) => {
        data.syncPlan.push({
          id: uid('sync'),
          direction: 'in',
          kind: 'pull',
          summary: 'Would pull contacts, appointments, and opportunities from HighLevel. Nothing was requested.',
          wouldSend: false,
          createdAt: new Date().toISOString(),
        })
        return { mode: 'dry_run' as const, pulled: 0 }
      })
    }
    const token = process.env.HIGHLEVEL_TOKEN!.trim()
    const location = process.env.HIGHLEVEL_LOCATION_ID?.trim() || 'Dbs7UaJZQxQa9Id1tniu'
    const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json', Version: '2021-07-28' }
    const urls = [
      `https://services.leadconnectorhq.com/contacts/?locationId=${location}`,
      `https://services.leadconnectorhq.com/opportunities/search?location_id=${location}`,
      `https://services.leadconnectorhq.com/calendars/events?locationId=${location}`,
    ]
    let pulled = 0
    for (const url of urls) {
      const response = await fetchImpl(url, { headers })
      if (!response.ok) continue
      const body = await response.json() as { contacts?: Record<string, unknown>[]; opportunities?: Record<string, unknown>[]; events?: Record<string, unknown>[] }
      const rows = body.contacts ?? body.opportunities ?? body.events ?? []
      for (const row of rows) {
        await this.receiveHighLevel('', { ...row, type: url.includes('opportunit') ? 'opportunity' : url.includes('calendar') ? 'appointment' : 'contact' }, true)
        pulled += 1
      }
    }
    return { mode: 'pulled' as const, pulled }
  }
}

async function driveHints(techs: Tech[], point: LatLng) {
  const homes = techs.map((tech) => techHome(tech))
  const indexed = techs.map((tech, index) => ({ tech, home: homes[index] })).filter((entry) => entry.home)
  let matrix: DriveMatrix | null = null
  if (indexed.length && validCoords(point.lat, point.lng)) {
    matrix = await lookupTable([...indexed.map((entry) => entry.home as LatLng), point])
  }
  return techs.map((tech) => {
    const home = techHome(tech)
    if (!home || !validCoords(point.lat, point.lng)) {
      return { techId: tech.id, name: tech.name, miles: null, minutes: null, hint: '' }
    }
    const homeIndex = indexed.findIndex((entry) => entry.tech.id === tech.id)
    const jobIndex = indexed.length
    const estimated = estimateDrive(home, point)
    const distanceM = matrix?.distanceM[homeIndex]?.[jobIndex] ?? estimated.distanceM
    const durationSec = matrix?.durationSec[homeIndex]?.[jobIndex] ?? estimated.durationSec
    return {
      techId: tech.id,
      name: tech.name,
      miles: Math.round((distanceM / 1609.344) * 10) / 10,
      minutes: Math.max(1, Math.round(durationSec / 60)),
      hint: formatDriveHint(distanceM, durationSec),
    }
  })
}

async function buildSuggestion(home: LatLng | null, stops: OptimizeStop[]) {
  const matrixPoints = home ? [home, ...stops] : stops
  const matrix = (matrixPoints.length >= 2 ? await lookupTable(matrixPoints) : null) ?? estimateMatrix(matrixPoints.length ? matrixPoints : [{ lat: 0, lng: 0 }])
  let jobIds = nearestNeighborOrder(home, stops, matrix)
  let source: 'osrm' | 'heuristic' = 'heuristic'
  const tripPoints = home ? [home, ...stops, home] : stops
  if (tripPoints.length >= 2) {
    const trip = await lookupTrip(tripPoints, Boolean(home))
    const fromTrip = trip ? orderFromTrip(trip, stops, Boolean(home)) : null
    if (fromTrip) {
      jobIds = fromTrip
      source = 'osrm'
    }
  }
  if (home && jobIds.length >= 2) {
    let closest = jobIds[0]
    let closestDistance = Number.POSITIVE_INFINITY
    for (const id of jobIds) {
      const stop = stops.find((entry) => entry.id === id)
      if (!stop) continue
      const distance = estimateDrive(home, stop).distanceM
      if (distance < closestDistance) {
        closest = id
        closestDistance = distance
      }
    }
    if (jobIds[jobIds.length - 1] !== closest) {
      jobIds = [...jobIds.filter((id) => id !== closest), closest]
    }
  }
  const last = stops.find((stop) => stop.id === jobIds[jobIds.length - 1])
  const endsNearHome = Boolean(home && last && jobIds.every((id) => {
    const stop = stops.find((entry) => entry.id === id)
    return !stop || estimateDrive(home, stop).distanceM + 1 >= estimateDrive(home, last).distanceM
  }))
  return { jobIds, matrix, source, endsNearHome }
}
