import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import QRCode from 'qrcode'
import { type CardFunding } from '../shared/billing.ts'
import { BRAND, PAYMENT_POLICY } from '../shared/brand.ts'
import { formatWhen, METHOD_LABEL, money, round2 } from '../shared/format.ts'
import { buildPreviews } from '../shared/preview.ts'
import { pendingChangeOrder } from '../shared/changeOrders.ts'
import { isDnd, jobMoney } from '../shared/selectors.ts'
import { customerMessageSkip } from '../shared/showUp.ts'
import { cashHeldBy } from '../shared/cashPay.ts'
import { techShortName } from '../shared/names.ts'
import { PAYMENT_APP_STORE, PAYMENT_PLAY_STORE, tapLaunchTotals, type TapCardChoice } from '../shared/paymentForStripe.ts'
import { androidTerminalIntent, STRIPE_TERMINAL_APP_STORE, stripeAppLinks, terminalIosUrl } from '../shared/stripeApps.ts'
import { payPageFooter } from '../shared/payMethods.ts'
import { payOverTimeCopy, tipFromPercent } from '../shared/payTip.ts'
import { tapDescription, tapReference } from '../shared/tapPay.ts'

function jobMemo(job: { id: string; jobNumber?: number | null }) {
  return tapReference(job.id, job.jobNumber)
}
import type { PayLink, Payment } from '../shared/types.ts'
import { api, post } from './api.ts'
import { useData, useSave } from './data.tsx'
import { useSession } from './session.tsx'
import { InvoiceDocument, type InvoiceView } from './invoice.tsx'
import { SendReviewButton } from './job.tsx'
import { getTapToPayDriver } from './payments/tapToPay.ts'
import { SignaturePad } from './signPad.tsx'
import { CreditSurchargeConfirm, InvoiceNote, SurchargeNotice } from './surchargeNotice.tsx'
import { DecimalInput } from './numberField.tsx'
import { ActionError, Logo, PayChip, Receipt, usePage } from './ui.tsx'

function useJob() {
  const { id = '' } = useParams()
  const { data } = useData()
  const job = data.jobs.find((item) => item.id === id)
  const customer = data.customers.find((item) => item.id === job?.customerId)
  const summary = job ? jobMoney(data, job) : null
  return { id, data, job, customer, summary }
}

function jobSigned(data: { estimates: { status: string; jobId: string | null; customerId: string }[] }, job: { id: string; customerId: string; paySignedAt: string | null; paySignName: string; estimateRemoteStatus?: string }) {
  if (job.paySignedAt && job.paySignName) return true
  if (job.estimateRemoteStatus === 'approved') return true
  return data.estimates.some((estimate) => estimate.status === 'signed' && (estimate.jobId === job.id || estimate.customerId === job.customerId))
}

function SignatureLock({ jobId }: { jobId: string }) {
  return (
    <div className="pad stack" data-testid="payment-locked">
      <span className="chip badge" data-testid="estimate-not-signed">Estimate not signed yet</span>
      <strong>Payment is locked</strong>
      <p>The customer needs to sign the estimate first.</p>
      <Link className="btn" to={`/jobs/${jobId}/sign`} data-testid="get-signature-first">Get signature first</Link>
    </div>
  )
}

export function PayHub() {
  usePage('Take payment', true)
  const { job, customer, summary, data } = useJob()
  const { session } = useSession()
  const [params] = useSearchParams()
  const save = useSave()
  const [linkNote, setLinkNote] = useState('')
  const office = session?.role === 'owner' || session?.role === 'office'
  if (!job || !customer || !summary) return <div className="pad">Job not found.</div>
  const onSite = data.settings.collectOnSite
  const latest = [...data.payments].reverse().find((payment) => payment.jobId === job.id && payment.status === 'succeeded')
  const pending = data.payments.find((payment) => payment.jobId === job.id && payment.status === 'pending')
  const pendingOrder = pendingChangeOrder(data, job.id)
  const due = summary.balance
  const tapMessage = params.get('tap')
  const payLink = data.links.find((entry) => entry.jobId === job.id)
  const payLinkSkip = customerMessageSkip({
    sampleDataOn: data.sampleData,
    customerTexts: data.customerTexts,
    customerLinked: job.customerLinked,
    phone: customer.phone,
    email: customer.email,
    dnd: isDnd(job),
    misterBrush: job.source === 'mister_brush',
    need: 'phone-or-email',
  })
  return (
    <div className="pad stack">
      <div className="between">
        <h2>{customer.name}</h2>
        <PayChip state={summary.state} label={cashHeldBy(data, job)} />
      </div>
      <p className="money" style={{ fontSize: '2rem', fontWeight: 750 }}>{money(due)}</p>
      <p className="muted">Balance due. Tips are extra.</p>
      {pendingOrder && (
        <section className="card stack" data-testid="pay-change-order-lock">
          <strong>Change order CO{pendingOrder.number} needs a signature</strong>
          <p>Payment stays locked until the customer signs the change order.</p>
          <Link className="btn" to={`/jobs/${job.id}/change-order`}>Get change order signature</Link>
        </section>
      )}
      <SurchargeNotice visible={data.surchargePlan.disclosureVisible} />
      {tapMessage && <p className="error" data-testid="tap-return-message">{tapMessage}</p>}
      {!onSite && <div className="card"><strong>Office setting: invoice link first.</strong><p className="muted">On-site tools are still here.</p></div>}
      {data.invoices.filter((invoice) => invoice.jobId === job.id).map((invoice) => (
        <Link key={invoice.id} className="btn secondary" to={`/invoices/${invoice.id}`}>Open invoice</Link>
      ))}
      {summary.state === 'paid' && latest && (
        <Receipt
          name={customer.name}
          lines={job.lines}
          amount={latest.amount}
          tip={latest.tip}
          surcharge={round2(latest.surcharge - (latest.surchargeRefunded ?? 0))}
          surchargePercent={latest.surchargePercent}
          disclosureVisible={data.surchargePlan.disclosureVisible}
          method={methodName(latest, Boolean(data.liveCharges))}
          when={formatWhen(latest.createdAt)}
          reference={latest.reference}
          last4={latest.last4}
        />
      )}
      {pending && <PendingCard payment={pending} />}
      {summary.state === 'paid' && !pendingOrder && (
        <section className="card stack" data-testid="paid-send-invoice">
          <strong>Payment received</strong>
          <p>Preview the paid invoice with photos, then press Send. Nothing is sent until you do.</p>
          <Link className="btn" to={`/jobs/${job.id}/send?kind=invoice`}>Send invoice and photos</Link>
        </section>
      )}
      {summary.balance > 0 && !pending && !jobSigned(data, job) && (
        <section className="card stack" data-testid="payment-locked">
          <span className="chip badge" data-testid="estimate-not-signed">Estimate not signed yet</span>
          <strong>Payment is locked</strong>
          <p>The customer needs to sign the estimate first.</p>
          <Link className="btn" to={`/jobs/${job.id}/sign`} data-testid="get-signature-first">Get signature first</Link>
        </section>
      )}
      {summary.balance > 0 && !pending && jobSigned(data, job) && !pendingOrder && (
        <section className="stack" data-testid="pay-hub-actions">
          <ActionError message={save.error} />
          <Link className="btn tap-launch" to={`/jobs/${job.id}/tap-stripe`} data-testid="tap-pay-hub">Tap to Pay</Link>
          <button
            className="btn"
            type="button"
            data-testid="send-pay-link-hub"
            disabled={save.pending || isDnd(job)}
            onClick={() => {
              void save.run(() => save.post<{ detail: string }>(`/api/jobs/${job.id}/pay-link/send`, {})).then((result) => {
                if (result) setLinkNote(result.detail)
              })
            }}
          >
            {payLink && !payLink.sentVia ? 'Send again' : 'Send payment link'}
          </button>
          {(linkNote || (payLink && !payLink.sentVia)) && (
            <p className="small" data-testid="pay-link-note">{linkNote || (payLinkSkip ? `Not texted. ${payLinkSkip}.` : 'Not texted')}</p>
          )}
          {isDnd(job) && <p className="small" data-testid="pay-link-skip">{session?.role === 'office' && job.source === 'mister_brush' ? 'Not texted. Mister Brush.' : 'Not texted. Do not disturb.'}</p>}
          <section className="card stack" data-testid="take-payment-zelle">
            <ZellePanel
              name={data.settings.zelleName || 'CROWDER AIR SOLUTIONS LLC'}
              tag={data.settings.zelleContact || 'expressairsolutions'}
              amount={due}
              memo={jobMemo(job)}
              disclosureVisible={data.surchargePlan.disclosureVisible}
              audience="tech"
            />
            <button
              className="btn secondary pay-small"
              type="button"
              data-testid="send-zelle"
              disabled={save.pending || isDnd(job)}
              onClick={() => {
                void save.run(() => save.post<{ detail: string }>(`/api/jobs/${job.id}/zelle/send`, {})).then((result) => {
                  if (result) setLinkNote(result.detail)
                })
              }}
            >
              Send Zelle
            </button>
          </section>
          <Link className="btn secondary pay-small" to={`/jobs/${job.id}/zelle`} data-testid="zelle-pending-link">Customer sent Zelle</Link>
          <Link className="btn secondary pay-small" to={`/jobs/${job.id}/cash`} data-testid="take-payment-cash">Cash</Link>
          {office && (
            <Link className="btn secondary pay-small" to={`/jobs/${job.id}/tap-stripe`} data-testid="office-paid-hub">It’s paid</Link>
          )}
          <p className="small muted">{onSite ? 'Card payments mark the job paid when Stripe confirms them.' : PAYMENT_POLICY}</p>
        </section>
      )}
      {job.status === 'completed' && <SendReviewButton jobId={job.id} />}
    </div>
  )
}

function methodName(payment: Payment, live = false): string {
  const label = METHOD_LABEL[payment.method] ?? 'Card on pay page (TEST)'
  return live ? label.replace(/ \(TEST\)$/, '') : label
}

function PendingCard({ payment }: { payment: Payment }) {
  const save = useSave()
  return (
    <section className="card stack">
      <strong>Zelle sent, waiting for the office to confirm</strong>
      <p>{money(payment.amount + payment.tip)} · {payment.reference}</p>
      <p className="muted">The job stays unpaid until the office confirms the deposit.</p>
      <ActionError message={save.error} />
      <button className="btn secondary" type="button" disabled={save.pending} onClick={() => save.run(() => save.post(`/api/payments/${payment.id}/resolve`, { action: 'clear' }))}>
        Zelle was not sent — clear hold
      </button>
    </section>
  )
}

const TIPS = [0, 10, 15, 20]

function DashboardTapSteps({ amount, reference }: { amount: number; reference: string }) {
  return (
    <section className="card stack">
      <strong>In the Stripe Dashboard app</strong>
      <ol className="plain">
        <li>Open the Stripe Dashboard app on this phone, signed in to the same Stripe account.</li>
        <li>Tap +, then Charge a card or send an invoice.</li>
        <li>Enter {money(amount)}.</li>
        <li>Add {reference} in the description or note.</li>
        <li>Choose Tap to Pay, then have the customer tap their card or phone.</li>
      </ol>
      <p className="small muted">This app matches the payment when Stripe sends the webhook. Nothing is charged from this screen.</p>
    </section>
  )
}

function PaymentForStripeTap() {
  const { job, customer, summary, data } = useJob()
  const save = useSave()
  const [step, setStep] = useState<'tip' | 'card' | 'open'>('tip')
  const [tipPct, setTipPct] = useState(0)
  const [cardChoice, setCardChoice] = useState<TapCardChoice | null>(null)
  const [launchUrl, setLaunchUrl] = useState('')
  const [showInstall, setShowInstall] = useState(false)
  if (!job || !customer || !summary) return <div className="pad">Job not found.</div>
  if (!jobSigned(data, job)) return <SignatureLock jobId={job.id} />
  if (pendingChangeOrder(data, job.id)) return <div className="pad stack" data-testid="pay-change-order-lock"><strong>The customer needs to sign the change order first.</strong><Link className="btn" to={`/jobs/${job.id}/change-order`}>Get change order signature</Link></div>
  const tip = tipFromPercent(summary.balance, tipPct)
  const choice = cardChoice ?? 'unknown'
  const totals = tapLaunchTotals(summary.balance, tip, choice, data.surchargePlan)
  const reference = jobMemo(job)

  async function openApp() {
    const started = await save.run(() => save.post<{ url: string }>(`/api/jobs/${job!.id}/tap/start`, { tip, cardChoice: choice }))
    if (!started) return
    setLaunchUrl(started.url)
    setShowInstall(false)
    setStep('open')
    const link = document.createElement('a')
    link.href = started.url
    link.rel = 'noreferrer'
    link.style.display = 'none'
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => {
      if (document.visibilityState === 'visible') setShowInstall(true)
    }, 2000)
  }

  return (
    <div className="pad stack">
      <h2>{customer.name}</h2>
      <p className="muted">Balance {money(summary.balance)}. Tips are extra and are not charged a fee.</p>
      {step === 'tip' && (
        <>
          <p>Add a tip?</p>
          <div className="chips">
            {TIPS.map((pct) => (
              <button key={pct} type="button" className={tipPct === pct ? 'chip selected' : 'chip'} data-testid={`tap-tip-${pct}`} onClick={() => setTipPct(pct)}>
                {pct === 0 ? 'No tip' : `${pct}% tip`}
              </button>
            ))}
          </div>
          <p className="money" style={{ fontSize: '1.6rem', fontWeight: 750 }}>{money(round2(summary.balance + tip))}</p>
          <button className="btn tap-launch" type="button" data-testid="tap-tip-continue" onClick={() => setStep('card')}>Continue</button>
        </>
      )}
      {step === 'card' && (
        <>
          <h3>Credit or debit card?</h3>
          {data.surchargePlan.disclosureVisible && <p className="muted">Card payments made in person have no surcharge.</p>}
          <button className="btn" type="button" data-testid="tap-card-credit" onClick={() => { setCardChoice('credit'); setStep('open') }}>Credit card</button>
          <button className="btn secondary" type="button" data-testid="tap-card-debit" onClick={() => { setCardChoice('debit'); setStep('open') }}>Debit card</button>
          <button className="btn secondary" type="button" data-testid="tap-card-prepaid" onClick={() => { setCardChoice('prepaid'); setStep('open') }}>Prepaid card</button>
          <button className="btn secondary" type="button" data-testid="tap-card-skip" onClick={() => { setCardChoice('unknown'); setStep('open') }}>Skip this choice</button>
          <button className="btn ghost" type="button" onClick={() => setStep('tip')}>Back to tip</button>
        </>
      )}
      {step === 'open' && cardChoice && (
        <>
          <section className="card stack">
            <p className="muted">Amount to charge</p>
            <p className="money" data-testid="tap-launch-amount" style={{ fontSize: '2rem', fontWeight: 750 }}>{money(totals.total)}</p>
            <p>Job {money(summary.balance)}{totals.tip > 0 ? ` · tip ${money(totals.tip)}` : ''}{totals.fee > 0 ? ` · credit fee ${money(totals.fee)}` : ''}</p>
            {data.surchargePlan.disclosureVisible && <p className="muted">No card surcharge on Tap to Pay.</p>}
            <p className="small muted">{reference}</p>
          </section>
          <ActionError message={save.error} />
          <button className="btn tap-launch" type="button" data-testid="tap-open-app" disabled={save.pending} onClick={() => void openApp()}>
            {save.pending ? 'Opening…' : 'Tap to Pay'}
          </button>
          <p className="small muted">Payment for Stripe opens with this amount. The job is marked paid only after this app checks the charge with Stripe.</p>
          {showInstall && (
            <section className="card stack" data-testid="tap-install">
              <strong>Payment for Stripe did not open.</strong>
              <p>Install the app, sign in with the Stripe account, then try Tap to Pay again.</p>
              <a className="btn secondary" href={PAYMENT_APP_STORE} target="_blank" rel="noreferrer">App Store</a>
              <a className="btn secondary" href={PAYMENT_PLAY_STORE} target="_blank" rel="noreferrer">Google Play</a>
            </section>
          )}
          {launchUrl && <p className="tiny muted">If the app is installed and nothing happened, tap Tap to Pay again.</p>}
          <details className="card">
            <summary>Other ways</summary>
            <div className="stack" style={{ marginTop: 12 }}>
              <DashboardTapSteps amount={totals.total} reference={reference} />
            </div>
          </details>
          <button className="btn ghost" type="button" onClick={() => setStep('card')}>Back to card choice</button>
        </>
      )}
      <Link className="btn secondary" to={`/jobs/${job.id}/pay`}>Back to payment</Link>
    </div>
  )
}

function StripeAppTapFlow() {
  const { job, customer, summary, data } = useJob()
  const { session } = useSession()
  const { reload } = useData()
  const save = useSave()
  const [copied, setCopied] = useState('')
  const [payState, setPayState] = useState<'idle' | 'waiting' | 'paid'>('idle')
  const [officeId, setOfficeId] = useState('')
  const description = job && customer ? tapDescription({
    jobId: job.id,
    jobNumber: job.jobNumber,
    customerName: customer.name,
    services: job.lines.map((line) => line.name),
    date: job.date,
  }) : ''

  useEffect(() => {
    if (!description || !jobSigned(data, job ?? { id: '', customerId: '', paySignedAt: null, paySignName: '' })) return
    void navigator.clipboard.writeText(description).then(() => setCopied('description')).catch(() => setCopied(''))
  }, [description, data, job])

  useEffect(() => {
    if (!job) return
    const jobId = job.id
    let cancelled = false
    async function check() {
      try {
        const status = await api<{ paid: boolean }>(`/api/jobs/${jobId}/tap/status`)
        if (cancelled) return
        setPayState(status.paid ? 'paid' : 'waiting')
        if (status.paid) await reload()
      } catch {
        if (!cancelled) setPayState('waiting')
      }
    }
    function onVisible() {
      if (document.visibilityState === 'visible') void check()
    }
    document.addEventListener('visibilitychange', onVisible)
    void check()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void check()
    }, 4000)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(timer)
    }
  }, [job, reload])

  if (!job || !customer || !summary) return <div className="pad">Job not found.</div>
  if (!jobSigned(data, job)) return <SignatureLock jobId={job.id} />
  if (pendingChangeOrder(data, job.id)) return <div className="pad stack" data-testid="pay-change-order-lock"><strong>The customer needs to sign the change order first.</strong><Link className="btn" to={`/jobs/${job.id}/change-order`}>Get change order signature</Link></div>
  const app = (data.tapApp ?? data.settings.tapToPayProvider) === 'stripe_dashboard' ? 'stripe_dashboard' : 'stripe_terminal'
  const links = stripeAppLinks(app)
  const enter = summary.balance
  const reference = jobMemo(job)
  const android = /android/i.test(navigator.userAgent)
  const iosUrl = terminalIosUrl(data.stripeTerminalIosUrl)
  const office = session?.role === 'owner' || session?.role === 'office'
  const openLabel = app === 'stripe_dashboard' ? 'Open Stripe Dashboard' : 'Open Stripe Terminal'

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(label)
    } catch {
      setCopied('')
    }
  }

  async function openApp() {
    const prepared = await save.run(() => save.post(`/api/jobs/${job!.id}/tap/prepare`, { tip: 0, cardChoice: 'unknown' }))
    if (!prepared) return
    setPayState('waiting')
    await copy('description', description)
    if (android) {
      window.location.href = androidTerminalIntent(links.playStore)
      return
    }
    window.location.href = iosUrl
    if (!iosUrl.startsWith('https://apps.apple.com/')) {
      window.setTimeout(() => {
        if (document.visibilityState === 'visible') window.location.href = STRIPE_TERMINAL_APP_STORE
      }, 1500)
    }
  }

  return (
    <div className="pad stack">
      <h2>{customer.name}</h2>
      <p className="money" data-testid="tap-stripe-amount" style={{ fontSize: '2.6rem', fontWeight: 750 }}>{money(enter)}</p>
      <p data-testid="tap-stripe-ref" style={{ fontSize: '1.4rem', fontWeight: 750 }}>{reference}</p>
      <p className="small" data-testid="tap-stripe-description">{description}</p>
      <button className="btn tap-launch" type="button" data-testid="tap-copy-description" onClick={() => void copy('description', description)}>Copy description</button>
      {copied === 'description' && <p className="small">Copied the description.</p>}
      {data.surchargePlan.disclosureVisible && <p className="muted">No card surcharge on Tap to Pay.</p>}
      <ActionError message={save.error} />
      <button className="btn tap-launch" type="button" data-testid="tap-open-stripe-app" disabled={save.pending} onClick={() => void openApp()}>
        {openLabel}
      </button>
      <p className="small" data-testid="tap-terminal-hint">In Terminal: type the amount shown above, paste into Description, then Charge.</p>
      {payState === 'paid' && <p data-testid="tap-paid">Paid ✓</p>}
      {payState === 'waiting' && <p data-testid="tap-waiting">Waiting for payment…</p>}
      {office && payState !== 'paid' && (
        <section className="card stack" data-testid="tap-office-paid">
          <strong>It’s paid</strong>
          <input value={officeId} onChange={(event) => setOfficeId(event.target.value)} placeholder="pi_ or ch_" data-testid="tap-office-id" />
          <button
            className="btn secondary"
            type="button"
            data-testid="tap-office-confirm"
            disabled={save.pending || !officeId.trim()}
            onClick={() => {
              void save.run(() => save.post(`/api/jobs/${job.id}/payments/tap-office`, { stripePaymentId: officeId.trim() })).then((result) => {
                if (result) {
                  setPayState('paid')
                  void reload()
                }
              })
            }}
          >
            It’s paid
          </button>
        </section>
      )}
      <Link className="btn secondary" to={`/jobs/${job.id}/link`} data-testid="tap-text-pay-link">{data.surchargePlan.disclosureVisible ? 'Text pay link instead (card fee applies to credit cards)' : 'Text pay link instead'}</Link>
      <Link className="btn secondary" to={`/jobs/${job.id}/pay`}>Back to payment</Link>
    </div>
  )
}

export function TapStripeFlow() {
  usePage('Tap to Pay', true)
  const { data } = useJob()
  const app = data.tapApp ?? data.settings.tapToPayProvider ?? 'stripe_terminal'
  if (app === 'payment_for_stripe') return <PaymentForStripeTap />
  return <StripeAppTapFlow />
}

export function TapReturnPage() {
  const [params] = useSearchParams()
  const [state, setState] = useState<'working' | 'success' | 'error'>('working')
  const [message, setMessage] = useState('Checking this Tap to Pay with Stripe…')
  const [jobId, setJobId] = useState(params.get('job') ?? '')
  const started = useRef('')

  useEffect(() => {
    document.title = 'Tap to Pay'
  }, [])

  useEffect(() => {
    const job = params.get('job') ?? ''
    const nonce = params.get('nonce') ?? ''
    const key = `${job}:${nonce}:${params.toString()}`
    if (!job || !nonce || started.current === key) return
    started.current = key
    setJobId(job)
    const body: Record<string, string> = { job, nonce }
    params.forEach((value, name) => { body[name] = value })
    post<{ status: string; jobId: string; paid?: boolean; message: string }>('/api/tap/return', body)
      .then((result) => {
        if (result.status === 'success' && result.paid) {
          setState('success')
          setMessage(result.message)
          setJobId(result.jobId)
          return
        }
        const next = result.message || 'Tap to Pay did not finish. Nothing was marked paid.'
        window.location.replace(`/jobs/${result.jobId || job}/pay?tap=${encodeURIComponent(next)}`)
      })
      .catch((err: Error) => {
        setState('error')
        setMessage(err.message)
      })
  }, [params])

  if (state === 'success') {
    return (
      <div className="welcome">
        <div className="welcome-inner stack" data-testid="tap-return-success">
          <Logo />
          <h1>Paid</h1>
          <p>{message}</p>
          <p className="muted">The invoice was finalized on the job. Nothing was texted or emailed.</p>
          <Link className="btn tap-launch" to={`/jobs/${jobId}`}>Back to the job</Link>
        </div>
      </div>
    )
  }

  return (
    <div className="welcome">
      <div className="welcome-inner stack">
        <Logo />
        <h1>{state === 'working' ? 'Checking payment' : 'Tap to Pay'}</h1>
        <p className={state === 'error' ? 'error' : 'muted'}>{message}</p>
        {jobId && <Link className="btn secondary" to={`/jobs/${jobId}/pay`}>Back to payment</Link>}
      </div>
    </div>
  )
}

export function TapFlow() {
  usePage('Tap to Pay', true)
  const { job, customer, summary, data } = useJob()
  const save = useSave()
  const navigate = useNavigate()
  const [step, setStep] = useState<'amount' | 'tap' | 'done' | 'declined'>('amount')
  const [amount, setAmount] = useState(summary?.balance ?? 0)
  const [tipPct, setTipPct] = useState(0)
  const [customTip, setCustomTip] = useState('')
  const [receipt, setReceipt] = useState<Payment | null>(null)
  const [funding, setFunding] = useState<CardFunding | null>(null)
  if (!job || !customer || !summary) return <div className="pad">Job not found.</div>
  if (!jobSigned(data, job)) return <SignatureLock jobId={job.id} />
  if (pendingChangeOrder(data, job.id)) return <div className="pad stack" data-testid="pay-change-order-lock"><strong>The customer needs to sign the change order first.</strong><Link className="btn" to={`/jobs/${job.id}/change-order`}>Get change order signature</Link></div>
  const tip = customTip !== '' ? round2(Number(customTip) || 0) : tipFromPercent(summary.balance, tipPct)
  const surcharge = 0
  const total = round2(amount + surcharge + tip)

  async function collect(outcome: 'succeeded' | 'declined') {
    const driver = getTapToPayDriver()
    await driver.prepare({ amountCents: Math.round(amount * 100), tipCents: Math.round(tip * 100), jobId: job!.id })
    const result = await driver.collect(outcome)
    const saved = await save.run(() => save.post<{ payment: Payment }>(`/api/jobs/${job!.id}/payments/tap`, {
      outcome: result.ok ? 'succeeded' : 'declined',
      amount,
      tip,
      funding: funding ?? 'unknown',
    }))
    if (!saved) return
    setReceipt(saved.payment)
    setStep(result.ok ? 'done' : 'declined')
  }

  return (
    <div className="pad stack">
      <p className="tiny">Test mode · no card is read</p>
      {step === 'amount' && (
        <>
          <label className="field">Amount
            <DecimalInput value={amount} onCommit={setAmount} />
          </label>
          <p className="muted">Balance is {money(summary.balance)}.</p>
          <div className="chips">
            {TIPS.map((pct) => (
              <button key={pct} type="button" className={customTip === '' && tipPct === pct ? 'chip selected' : 'chip'} onClick={() => { setTipPct(pct); setCustomTip('') }}>
                {pct === 0 ? 'No tip' : `${pct}%`}
              </button>
            ))}
          </div>
          <label className="field">Custom tip
            <input inputMode="decimal" value={customTip} placeholder="Optional" onChange={(event) => setCustomTip(event.target.value)} />
          </label>
          <div className="chips">
            <button type="button" className={funding === 'credit' ? 'chip selected' : 'chip'} onClick={() => setFunding('credit')}>Credit card</button>
            <button type="button" className={funding === 'debit' ? 'chip selected' : 'chip'} onClick={() => setFunding('debit')}>Debit card</button>
            <button type="button" className={funding === 'prepaid' ? 'chip selected' : 'chip'} onClick={() => setFunding('prepaid')}>Prepaid card</button>
          </div>
          {data.surchargePlan.disclosureVisible && <p className="muted">No card surcharge on Tap to Pay.</p>}
          <p className="money" style={{ fontSize: '2rem', fontWeight: 750 }}>{money(total)}</p>
          <button className="btn" type="button" data-testid="tap-continue" disabled={!funding} onClick={() => setStep('tap')}>Continue</button>
        </>
      )}
      {step === 'tap' && (
        <>
          <div className="tap-stage" aria-hidden="true">
            <div className="tap-phone">
              <div className="tap-ring" />
              <div className="tap-word">Hold card here</div>
            </div>
          </div>
          <h2>Ask the customer to tap</h2>
          <p>Hold a contactless card or phone to the back of this phone. This practice button does not use NFC.</p>
          <p className="money" style={{ fontSize: '1.6rem', fontWeight: 750 }}>{money(total)}</p>
          <ActionError message={save.error} />
          <button className="btn" type="button" disabled={save.pending} data-testid="tap-success" onClick={() => collect('succeeded')}>
            {save.pending ? 'Reading…' : 'Simulate successful tap'}
          </button>
          <button className="btn secondary" type="button" disabled={save.pending} data-testid="tap-decline" onClick={() => collect('declined')}>
            Simulate decline
          </button>
        </>
      )}
      {step === 'done' && receipt && (
        <>
          <h2>Tap accepted</h2>
          <Receipt name={customer.name} lines={job.lines} amount={receipt.amount} tip={receipt.tip} surcharge={round2(receipt.surcharge - (receipt.surchargeRefunded ?? 0))} surchargePercent={receipt.surchargePercent} disclosureVisible={data.surchargePlan.disclosureVisible} method="Tap to Pay (TEST)" when={formatWhen(receipt.createdAt)} reference={receipt.reference} last4={receipt.last4} />
          <button className="btn" type="button" onClick={() => navigate(`/jobs/${job.id}`)}>Done</button>
        </>
      )}
      {step === 'declined' && (
        <>
          <h2>Card declined</h2>
          <p>No charge was attempted. Try the tap again, or use the pay link or Zelle.</p>
          <button className="btn" type="button" onClick={() => setStep('tap')}>Try tap again</button>
          <Link className="btn secondary" to={`/jobs/${job.id}/link`}>Use pay link</Link>
          <Link className="btn secondary" to={`/jobs/${job.id}/zelle`}>Use Zelle</Link>
        </>
      )}
    </div>
  )
}

export function LinkFlow() {
  usePage('Pay link', true)
  const { id, job, customer, summary, data } = useJob()
  const { session } = useSession()
  const save = useSave()
  const [link, setLink] = useState<PayLink | null>(null)
  const [qr, setQr] = useState('')
  const [channel, setChannel] = useState<'sms' | 'email'>('sms')
  const [copied, setCopied] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const signed = Boolean(job && jobSigned(data, job))
  useEffect(() => {
    if (!signed) return
    let cancel = false
    post<PayLink>(`/api/jobs/${id}/links`)
      .then((next) => { if (!cancel) setLink(next) })
      .catch((err: Error) => { if (!cancel) setLoadError(err.message) })
    return () => { cancel = true }
  }, [id, signed])

  const url = link ? `${window.location.origin}/pay/${link.token}` : ''
  useEffect(() => {
    if (!url) return
    void QRCode.toDataURL(url, { margin: 1, width: 280, color: { dark: '#1B354B', light: '#FFFFFF' } }).then(setQr)
  }, [url])

  if (!job || !customer || !summary) return <div className="pad">Job not found.</div>
  if (!jobSigned(data, job)) return <SignatureLock jobId={job.id} />
  if (pendingChangeOrder(data, job.id)) return <div className="pad stack" data-testid="pay-change-order-lock"><strong>The customer needs to sign the change order first.</strong><Link className="btn" to={`/jobs/${job.id}/change-order`}>Get change order signature</Link></div>
  const dnd = isDnd(job)
  const preview = url ? buildPreviews(summary.balance, url, data.surchargePlan.disclosureVisible, {
    customerName: customer.name,
    jobId: job.id,
    jobNumber: job.jobNumber,
    zelleTag: data.settings.zelleContact,
    zelleName: data.settings.zelleName,
  }) : null

  return (
    <div className="pad stack">
      <p className="tiny">Payment link. The customer can add a tip on the pay page. Zelle stays available.</p>
      {summary.balance >= (data.settings.payOverTimeMinimum ?? 500) && <p className="badge" data-testid="pay-over-time">Pay over time available</p>}
      <p className="small muted">{!data.sampleData && data.customerTexts ? 'Send this link to the customer, or let them scan the QR code.' : 'The customer opens this link. This app does not text or email them.'}</p>
      <SurchargeNotice visible={data.surchargePlan.disclosureVisible} />
      {loadError && <p className="error">{loadError}</p>}
      {qr && <img className="qr" src={qr} alt="QR code for the payment page" />}
      <p className="small" style={{ wordBreak: 'break-all' }}>{url}</p>
      <button
        className="btn secondary"
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url)
            setCopied(true)
          } catch {
            setCopied(false)
          }
        }}
      >
        {copied ? 'Copied' : 'Copy link'}
      </button>
      {dnd ? (
        <div className="card stack">
          <strong>Do not text or email this customer.</strong>
          <p>{session?.role === 'office' && job.source === 'mister_brush' ? 'Mister Brush jobs are do-not-disturb. They can still pay on this phone.' : 'They can still pay on this phone.'}</p>
        </div>
      ) : (
        <>
          <div className="seg">
            <button type="button" className={channel === 'sms' ? 'active' : ''} onClick={() => setChannel('sms')}>Text</button>
            <button type="button" className={channel === 'email' ? 'active' : ''} onClick={() => setChannel('email')}>Email</button>
          </div>
          {preview && <pre className="preview">{channel === 'sms' ? preview.sms : `From: ${preview.emailFrom}\nSubject: ${preview.emailSubject}\n\n${preview.emailBody}`}</pre>}
          <ActionError message={save.error} />
          <button
            className="btn"
            type="button"
            data-testid="link-send"
            disabled={!link || save.pending}
            onClick={() => link && save.run(() => (!data.sampleData && data.customerTexts ? save.post(`/api/jobs/${job.id}/pay-link/send`, {}) : save.post(`/api/links/${link.token}/sent`, { via: channel })))} 
          >
            {!data.sampleData && data.customerTexts ? 'Send payment link' : `Record demo ${channel === 'sms' ? 'text' : 'email'}`}
          </button>
          {link?.sentAt && <p className="muted">{!data.sampleData && data.customerTexts ? `Payment link sent (${link.sentVia === 'email' ? 'email' : 'text'}).` : 'A demo send was recorded. Nothing left this phone.'}</p>}
        </>
      )}
      {link && <Link className="btn secondary" to={`/pay/${link.token}`} data-testid="link-open">Open the pay page</Link>}
      <p className="small muted">{BRAND.phone} · {BRAND.email}</p>
    </div>
  )
}

export function CashFlow() {
  usePage('Cash', true)
  const { job, customer, summary, data } = useJob()
  const { reload } = useData()
  const save = useSave()
  const navigate = useNavigate()
  const [amount, setAmount] = useState(summary?.balance ?? 0)
  const [tip, setTip] = useState(0)
  if (!job || !customer || !summary) return <div className="pad">Job not found.</div>
  if (!jobSigned(data, job)) return <SignatureLock jobId={job.id} />
  if (pendingChangeOrder(data, job.id)) return <div className="pad stack" data-testid="pay-change-order-lock"><strong>The customer needs to sign the change order first.</strong><Link className="btn" to={`/jobs/${job.id}/change-order`}>Get change order signature</Link></div>
  const tech = data.techs.find((entry) => entry.id === job.techId)
  const techName = techShortName(tech?.name)
  if (summary.state === 'paid') {
    return (
      <div className="pad stack">
        <p className="chip pay-paid" data-testid="cash-paid-label">{cashHeldBy(data, job) ?? 'Paid'}</p>
        <section className="card stack" data-testid="paid-send-invoice">
          <strong>Payment received</strong>
          <p>Preview the paid invoice with photos, then press Send. Nothing is sent until you do.</p>
          <Link className="btn" to={`/jobs/${job.id}/send?kind=invoice`}>Send invoice and photos</Link>
        </section>
      </div>
    )
  }
  return (
    <div className="pad stack" data-testid="cash-confirm">
      <h2>{customer.name}</h2>
      <p className="muted">Confirm the cash received. The amount starts at the job total. A cash tip is optional and stays with {techName}.</p>
      <label className="field">Amount received
        <DecimalInput value={amount} onCommit={setAmount} testId="cash-amount" />
      </label>
      <label className="field">Cash tip
        <DecimalInput value={tip} onCommit={setTip} testId="cash-tip" />
      </label>
      <p className="small muted">No card surcharge on cash. The cash stays with {techName} until it is handed in.</p>
      <ActionError message={save.error} />
      <button
        className="btn tap-launch"
        type="button"
        data-testid="confirm-cash"
        disabled={save.pending}
        onClick={() => {
          void save.run(() => save.post(`/api/jobs/${job.id}/payments/cash`, { amount, tip })).then((result) => {
            if (result) void reload().then(() => navigate(`/jobs/${job.id}/pay`))
          })
        }}
      >
        Confirm cash received
      </button>
      <Link className="btn secondary" to={`/jobs/${job.id}/pay`}>Back to payment</Link>
    </div>
  )
}

export function ZelleFlow() {
  usePage('Zelle pending', true)
  const { job, summary, data } = useJob()
  const save = useSave()
  const navigate = useNavigate()
  const [amount, setAmount] = useState(String(summary?.balance ?? 0))
  if (!job || !summary) return <div className="pad">Job not found.</div>
  if (!jobSigned(data, job)) return <SignatureLock jobId={job.id} />
  if (pendingChangeOrder(data, job.id)) return <div className="pad stack" data-testid="pay-change-order-lock"><strong>The customer needs to sign the change order first.</strong><Link className="btn" to={`/jobs/${job.id}/change-order`}>Get change order signature</Link></div>
  if (summary.state === 'pending') {
    return (
      <div className="pad stack" data-testid="zelle-waiting">
        <h2>Zelle sent, waiting for the office to confirm</h2>
        <p>The job stays unpaid until the office confirms the deposit.</p>
        <Link className="btn secondary" to={`/jobs/${job.id}`}>Back to the job</Link>
      </div>
    )
  }
  return (
    <form
      className="pad stack"
      onSubmit={(event) => {
        event.preventDefault()
        void save.run(() => save.post(`/api/jobs/${job.id}/payments/zelle`, { amount: Number(amount) })).then((result) => {
          if (result) navigate(`/jobs/${job.id}`)
        })
      }}
    >
      <h2>Customer sent Zelle</h2>
      <p>Mark the Zelle as pending. The office confirms the deposit before this job counts as paid.{data.surchargePlan.disclosureVisible ? ' No card surcharge.' : ''}</p>
      <label className="field">Amount
        <input inputMode="decimal" data-testid="zelle-pending-amount" value={amount} onChange={(event) => setAmount(event.target.value)} />
      </label>
      <ActionError message={save.error} />
      <button className="btn" type="submit" disabled={save.pending} data-testid="zelle-pending">Mark Zelle pending</button>
    </form>
  )
}

type PayChoice = 'card' | 'apple_pay' | 'google_pay' | 'affirm' | 'klarna' | 'amazon_pay' | 'link'

type PayView = {
  customerName: string
  services: { name: string; price: number; description?: string }[]
  balance: number
  state: string
  phone: string
  email: string
  legalName: string
  business: string
  paidAmount: number
  tipAmount: number
  held?: boolean
  pendingMethod?: string | null
  signed?: boolean
  changeOrderPending?: boolean
  signatureName?: string
  surchargePercent?: number
  surchargeEnabled?: boolean
  disclosureVisible?: boolean
  surchargeWallets?: boolean
  creditSurcharge?: number
  payOverTime?: boolean
  invoiceId?: string | null
  stripe?: { mode: 'local' | 'stripe_test' | 'stripe_live'; liveCharges: boolean; publishableKey?: string }
  zelle?: { name: string; tag: string; memo: string }
  jobCode?: string
}

function livePayPage(view: { stripe?: { mode?: string; publishableKey?: string } } | null) {
  const key = view?.stripe?.publishableKey ?? ''
  return view?.stripe?.mode === 'stripe_live' || key.startsWith('pk_live_')
}

const LATER_METHODS: { method: PayChoice; label: string }[] = [
  { method: 'affirm', label: 'Affirm (test)' },
  { method: 'klarna', label: 'Klarna (test)' },
  { method: 'amazon_pay', label: 'Amazon Pay (test)' },
]

export function PayPage() {
  const { token = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const [view, setView] = useState<PayView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tipPct, setTipPct] = useState(0)
  const [choice, setChoice] = useState<PayChoice | 'stripe' | null>(null)
  const [funding, setFunding] = useState<CardFunding | null>(null)
  const [cardLast4, setCardLast4] = useState('')
  const [cardOutcome, setCardOutcome] = useState<'succeeded' | 'failed'>('succeeded')
  const [pending, setPending] = useState(false)
  const [done, setDone] = useState(false)
  const [invoice, setInvoice] = useState<InvoiceView | null>(null)
  const [notice, setNotice] = useState('')
  const [signName, setSignName] = useState('')
  const [signData, setSignData] = useState('')

  async function loadInvoice() {
    try {
      setInvoice(await api<InvoiceView>(`/api/pay/${token}/invoice`))
    } catch {
      setInvoice(null)
    }
  }

  useEffect(() => {
    let cancel = false
    api<PayView>(`/api/pay/${token}`).then((next) => {
      if (cancel) return
      setView(next)
      if (next.invoiceId) void loadInvoice()
    }).catch((err: Error) => {
      if (!cancel) setError(err.message)
    })
    return () => { cancel = true }
  }, [token])

  useEffect(() => {
    document.title = 'Pay Express Air'
  }, [])

  const checkoutStarted = useRef('')
  useEffect(() => {
    const checkout = params.get('checkout')
    const sessionId = params.get('session_id') ?? ''
    if (!token || !checkout) return
    const key = `${token}:${checkout}:${sessionId}`
    if (checkoutStarted.current === key) return
    checkoutStarted.current = key
    setParams({}, { replace: true })
    if (checkout === 'cancel') {
      setNotice('Checkout was canceled. Nothing was charged.')
      return
    }
    if (checkout !== 'success' || !(sessionId.startsWith('cs_test_') || sessionId.startsWith('cs_live_'))) return
    setPending(true)
    post<{ paid?: boolean; view: PayView }>(`/api/pay/${token}/checkout/complete`, { sessionId })
      .then((result) => {
        setView(result.view)
        if (result.paid) {
          setDone(true)
          void loadInvoice()
        } else {
          setNotice('This payment is processing. The invoice is ready after it settles.')
        }
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setPending(false))
  }, [token, params, setParams])

  function tipAmount() {
    return view ? tipFromPercent(view.balance, tipPct) : 0
  }

  async function startSecurePay() {
    setPending(true)
    setError(null)
    try {
      const started = await post<{ url?: string; alreadyPaid?: boolean; view?: PayView }>(`/api/pay/${token}/checkout`, { tipPercent: tipPct })
      if (started.alreadyPaid && started.view) {
        setView(started.view)
        setDone(true)
        void loadInvoice()
        return
      }
      if (!started.url) throw new Error('Checkout did not start.')
      window.location.assign(started.url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout did not start.')
      setPending(false)
    }
  }

  function cardTotals(nextFunding: CardFunding | 'non_card', method: PayChoice | 'stripe' | null = choice) {
    if (!view) return { surcharge: 0, tip: 0, total: 0 }
    const tip = tipAmount()
    const wallet = method === 'apple_pay' || method === 'google_pay' || method === 'amazon_pay'
    const surcharge = nextFunding === 'credit' && (!wallet || view.surchargeWallets) ? (view.creditSurcharge ?? 0) : 0
    return { surcharge, tip, total: round2(view.balance + surcharge + tip) }
  }

  async function sign() {
    setPending(true)
    setError(null)
    try {
      const next = await post<PayView>(`/api/pay/${token}/sign`, { signatureName: signName, signatureDataUrl: signData })
      setView(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the signature.')
    } finally {
      setPending(false)
    }
  }

  async function pay(method: PayChoice | 'zelle', outcome: 'succeeded' | 'failed', last4 = '', nextFunding?: CardFunding) {
    if (!view) return
    setPending(true)
    setError(null)
    try {
      const tip = tipAmount()
      const result = await post<{ paid?: boolean; view: PayView }>(`/api/pay/${token}`, { method, outcome, tip, last4, funding: nextFunding })
      setView(result.view)
      setChoice(null)
      setFunding(null)
      if (result.paid) {
        setDone(true)
        void loadInvoice()
      } else if (method === 'zelle') setNotice('Zelle is marked pending. The office confirms it after the deposit shows in the bank.')
      else if (outcome === 'failed') setError(livePayPage(view) ? 'That card was declined. Nothing was charged.' : 'That test card was declined. Nothing was charged.')
    } catch (err) {
      setError(err instanceof Error ? err.message : livePayPage(view) ? 'Could not record the payment.' : 'Could not record the test payment.')
    } finally {
      setPending(false)
    }
  }

  if (error && !view) {
    return <div className="welcome"><div className="welcome-inner"><Logo /><p className="error">{error}</p></div></div>
  }
  if (!view) return <div className="welcome"><div className="welcome-inner"><Logo /><p>Loading the invoice…</p></div></div>

  const signed = Boolean(view.signed)
  const cardFunding = choice === 'card' || choice === 'apple_pay' || choice === 'google_pay' || choice === 'amazon_pay' ? funding : 'non_card'
  const totals = cardTotals(cardFunding ?? 'unknown')

  return (
    <div className="pay-page">
      <header className="pay-top">
        <Logo small />
        <p className="tiny" style={{ marginTop: 10 }}>{view.business}</p>
        <p className="pay-amount" data-testid="pay-amount">{money(view.balance <= 0 || done ? (invoice?.total ?? view.paidAmount) : round2(view.balance + tipAmount()))}</p>
        <p className="contact-line">{view.customerName}</p>
        <SurchargeNotice visible={Boolean(view.disclosureVisible && view.balance > 0 && !done)} />
      </header>
      <div className="pad stack" style={{ maxWidth: 520, margin: '0 auto' }}>
        {view.held ? (
          <div className="card stack">
            <h2>{view.pendingMethod === 'zelle' ? 'Waiting on the office' : 'Payment processing'}</h2>
            <p>{view.pendingMethod === 'zelle'
              ? 'A Zelle payment is already marked for this job. This page stays paused until the office confirms it or clears it.'
              : 'This payment is processing. The invoice is ready after it settles.'}</p>
          </div>
        ) : view.balance <= 0 || done ? (
          <div className="stack">
            <div className="card stack" data-testid="pay-success">
              <h2>Payment received</h2>
              <p>Thank you. Your receipt is below.</p>
              <p className="muted">{BRAND.phone}</p>
            </div>
            {invoice && <InvoiceDocument invoice={invoice} asReceipt />}
          </div>
        ) : view.changeOrderPending ? (
          <section className="card stack" data-testid="pay-change-order-lock">
            <h2>The customer needs to sign the change order first.</h2>
            <p>Payment stays locked until the change order is signed.</p>
          </section>
        ) : !signed ? (
          <section className="card stack" data-testid="sign-before-pay">
            <h2>The customer needs to sign the estimate first.</h2>
            <p>Sign the service agreement with a finger or the mouse, then type your name. Payment stays off until this is saved.</p>
            <SignaturePad onChange={setSignData} />
            <label className="field">Type your name
              <input value={signName} onChange={(event) => setSignName(event.target.value)} autoComplete="name" />
            </label>
            <button className="btn" type="button" data-testid="save-signature" disabled={pending || !signName.trim() || !signData.startsWith('data:image/')} onClick={() => void sign()}>
              Save signature
            </button>
            <button className="btn secondary" type="button" disabled>Zelle</button>
            {error && <p className="error">{error}</p>}
          </section>
        ) : (
          <>
            <p className="muted">Signed by {view.signatureName}.</p>
            <InvoiceNote visible={view.disclosureVisible} />
            <div className="card stack">
              <strong>{view.customerName}</strong>
              {view.services.map((line) => (
                <div key={line.name}>
                  <div className="between"><span>{line.name}</span><span className="money">{money(line.price)}</span></div>
                  {line.description ? <p className="small muted keep-lines">{line.description}</p> : null}
                </div>
              ))}
              <div className="between"><span>Services</span><span className="money">{money(view.balance)}</span></div>
            </div>
            <div className="chips">
              {TIPS.map((pct) => (
                <button key={pct} className={tipPct === pct ? 'chip selected' : 'chip'} type="button" data-testid={`pay-tip-${pct}`} onClick={() => setTipPct(pct)}>{pct === 0 ? 'No tip' : `${pct}%`}</button>
              ))}
            </div>
            <div className="between"><span>Tip</span><span className="money" data-testid="pay-tip-amount">{money(tipAmount())}</span></div>
            <div className="between"><strong>Total</strong><strong className="money" data-testid="pay-total">{money(round2(view.balance + tipAmount()))}</strong></div>
            {(view.stripe?.mode === 'stripe_test' || view.stripe?.mode === 'stripe_live') && view.stripe.publishableKey ? (
              <button className="btn" type="button" data-testid="pay-securely" disabled={pending} onClick={() => void startSecurePay()}>
                Pay {money(round2(view.balance + tipAmount()))} securely
              </button>
            ) : (
              <>
                <button className="btn tap-launch" type="button" data-testid="express-pay" onClick={() => { setChoice('apple_pay'); setFunding(null) }}>Pay with Apple Pay / Google Pay</button>
                <button className="btn" type="button" data-testid="choose-card" onClick={() => { setChoice('card'); setFunding(null) }}>Card</button>
              </>
            )}
            {payOverTimeCopy(round2(view.balance + tipAmount())) && <p data-testid="pay-methods-copy">{payOverTimeCopy(round2(view.balance + tipAmount()))}</p>}
            {choice && choice !== 'card' && choice !== 'stripe' && (
              <section className="card stack">
                {(choice === 'apple_pay' || choice === 'google_pay' || choice === 'amazon_pay') && (
                  <div className="chips">
                    <button type="button" className={funding === 'credit' ? 'chip selected' : 'chip'} onClick={() => setFunding('credit')}>Credit card</button>
                    <button type="button" className={funding === 'debit' ? 'chip selected' : 'chip'} onClick={() => setFunding('debit')}>Debit card</button>
                    <button type="button" className={funding === 'prepaid' ? 'chip selected' : 'chip'} onClick={() => setFunding('prepaid')}>Prepaid card</button>
                  </div>
                )}
                <div className="between"><span>Job amount</span><span className="money">{money(view.balance)}</span></div>
                <div className="between"><span>Tip</span><span className="money">{money(totals.tip)}</span></div>
                {funding || (choice !== 'apple_pay' && choice !== 'google_pay' && choice !== 'amazon_pay') ? (
                  <CreditSurchargeConfirm
                    visible={view.disclosureVisible}
                    surcharge={totals.surcharge}
                    amount={round2(view.balance + totals.tip)}
                    total={totals.total}
                    funding={funding ?? 'non_card'}
                    pending={pending}
                    onPay={() => void pay(choice, 'succeeded', '', funding ?? undefined)}
                    onOther={() => { setChoice(null); setFunding(null) }}
                  />
                ) : null}
              </section>
            )}
            {choice === 'card' && (
              <>
                {!view.disclosureVisible && (
                  <div className="chips">
                    <button type="button" className={funding === 'credit' ? 'chip selected' : 'chip'} data-testid="funding-credit" onClick={() => setFunding('credit')}>Credit card</button>
                    <button type="button" className={funding === 'debit' ? 'chip selected' : 'chip'} data-testid="funding-debit" onClick={() => setFunding('debit')}>Debit card</button>
                    <button type="button" className={funding === 'prepaid' ? 'chip selected' : 'chip'} data-testid="funding-prepaid" onClick={() => setFunding('prepaid')}>Prepaid card</button>
                  </div>
                )}
                {(view.disclosureVisible || funding) && <CardForm pending={pending} reviewOnly={Boolean(view.disclosureVisible)} onPay={(outcome, last4) => {
                  if (!view.disclosureVisible) {
                    if (funding) void pay('card', outcome, last4, funding)
                    return
                  }
                  setCardOutcome(outcome)
                  setCardLast4(last4)
                }} />}
                {view.disclosureVisible && cardLast4 && (
                  <div className="chips">
                    <button type="button" className={funding === 'credit' ? 'chip selected' : 'chip'} data-testid="funding-credit" onClick={() => setFunding('credit')}>Credit card</button>
                    <button type="button" className={funding === 'debit' ? 'chip selected' : 'chip'} data-testid="funding-debit" onClick={() => setFunding('debit')}>Debit card</button>
                    <button type="button" className={funding === 'prepaid' ? 'chip selected' : 'chip'} data-testid="funding-prepaid" onClick={() => setFunding('prepaid')}>Prepaid card</button>
                  </div>
                )}
                {view.disclosureVisible && cardLast4 && funding && (
                  <CreditSurchargeConfirm
                    visible={view.disclosureVisible}
                    surcharge={totals.surcharge}
                    amount={round2(view.balance + totals.tip)}
                    total={totals.total}
                    funding={funding}
                    pending={pending}
                    onPay={() => void pay('card', cardOutcome, cardLast4, funding)}
                    onOther={() => { setChoice(null); setFunding(null); setCardLast4('') }}
                  />
                )}
              </>
            )}
            {!((view.stripe?.mode === 'stripe_test' || view.stripe?.mode === 'stripe_live') && view.stripe.publishableKey) && LATER_METHODS.map((item) => (
              <button key={item.method} className="btn secondary" type="button" data-testid={`pay-${item.method}`} onClick={() => { setChoice(item.method); setFunding(null) }}>{item.label}</button>
            ))}
            {view.zelle && (
              <details className="card zelle-fold" data-testid="pay-zelle">
                <summary>Pay with Zelle instead</summary>
                <ZellePanel
                  name={view.zelle.name}
                  tag={view.zelle.tag}
                  amount={round2(view.balance + tipAmount())}
                  memo={view.jobCode || view.zelle.memo}
                  disclosureVisible={view.disclosureVisible}
                  audience="customer"
                />
                <button className="btn" type="button" disabled={pending} data-testid="pay-zelle-sent" onClick={() => void pay('zelle', 'succeeded')}>
                  I sent this with Zelle
                </button>
              </details>
            )}
            <p className="small muted" data-testid="pay-footer">
              {payPageFooter({ mode: view.stripe?.mode, publishableKey: view.stripe?.publishableKey })}
            </p>
            {notice && <p>{notice}</p>}
            {error && <p className="error">{error}</p>}
          </>
        )}
      </div>
    </div>
  )
}

function CardForm({ pending, reviewOnly, onPay }: { pending: boolean; reviewOnly?: boolean; onPay: (outcome: 'succeeded' | 'failed', last4: string) => void }) {
  const [number, setNumber] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)
  return (
    <form
      className="card stack"
      onSubmit={(event) => {
        event.preventDefault()
        const digits = number.replace(/\D/g, '')
        if (digits.length < 12) {
          setLocalError('Enter a test card number.')
          return
        }
        if (!reviewOnly) setNumber('')
        onPay(digits.startsWith('4000') ? 'failed' : 'succeeded', digits.slice(-4))
      }}
    >
      <strong>Card (test)</strong>
      <label className="field">Card number
        <input inputMode="numeric" autoComplete="off" value={number} onChange={(event) => setNumber(event.target.value)} placeholder="4242 4242 4242 4242" />
      </label>
      <div className="btn-row">
        <label className="field">Exp
          <input autoComplete="off" placeholder="12 / 28" />
        </label>
        <label className="field">CVC
          <input autoComplete="off" placeholder="123" />
        </label>
      </div>
      {localError && <p className="error">{localError}</p>}
      <button className="btn" type="submit" disabled={pending} data-testid="card-pay">{reviewOnly ? 'Continue' : 'Pay with card (test)'}</button>
    </form>
  )
}

function CopyValue({ label, value, testId }: { label: string; value: string; testId: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      className="btn secondary"
      type="button"
      data-testid={testId}
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => setCopied(true)).catch(() => setCopied(false))
      }}
    >
      {copied ? `Copied ${label}` : `Copy ${label}`}
    </button>
  )
}

export function ZellePanel({ name, tag, amount, memo, disclosureVisible, audience }: { name: string; tag: string; amount: number; memo: string; disclosureVisible?: boolean; audience: 'tech' | 'customer' }) {
  const qr = <img className="zelle-qr" src="/zelle-qr.png" width={680} height={680} alt={`Zelle code for ${name}, tag ${tag}`} data-testid="zelle-qr" />
  if (audience === 'tech') {
    return (
      <section className="zelle-pay" data-testid="tech-zelle-view">
        {disclosureVisible && <p className="tiny">No card surcharge on Zelle</p>}
        {qr}
        <dl className="zelle-details" data-testid="zelle-details">
          <div><dt>Tag</dt><dd data-testid="zelle-tag">{tag}</dd></div>
          <div><dt>Payee</dt><dd data-testid="zelle-name">{name}</dd></div>
          <div><dt>Amount</dt><dd className="money" data-testid="zelle-amount">{money(amount)}</dd></div>
          <div><dt>Memo</dt><dd data-testid="zelle-memo">{memo}</dd></div>
        </dl>
      </section>
    )
  }
  return (
    <section className="zelle-pay" data-testid="customer-zelle-view">
      {disclosureVisible && <p className="tiny">No card surcharge on Zelle</p>}
      <ol className="zelle-steps" data-testid="zelle-steps">
        <li>Open your bank app and choose Zelle.</li>
        <li>Send to: <span data-testid="zelle-tag">{tag}</span></li>
        <li>Check the name says <span data-testid="zelle-name">{name}</span>.</li>
        <li>Amount: <strong className="money" data-testid="zelle-amount">{money(amount)}</strong></li>
        <li>Memo: <strong data-testid="zelle-memo">{memo}</strong></li>
      </ol>
      {qr}
      <p className="zelle-scan">Or scan this QR code in your bank app.</p>
      <CopyValue label="tag" value={tag} testId="copy-zelle-tag" />
      <CopyValue label="amount" value={amount.toFixed(2)} testId="copy-zelle-amount" />
      <CopyValue label="memo" value={memo} testId="copy-zelle-memo" />
    </section>
  )
}

export function ZelleQrPage() {
  usePage('Zelle QR', true)
  const { job, summary, data } = useJob()
  if (!job || !summary) return <div className="pad">Job not found.</div>
  if (!jobSigned(data, job)) return <SignatureLock jobId={job.id} />
  if (pendingChangeOrder(data, job.id)) return <div className="pad stack" data-testid="pay-change-order-lock"><strong>The customer needs to sign the change order first.</strong><Link className="btn" to={`/jobs/${job.id}/change-order`}>Get change order signature</Link></div>
  return (
    <div className="zelle-full" data-testid="zelle-fullscreen">
      <ZellePanel name="CROWDER AIR SOLUTIONS LLC" tag="expressairsolutions" amount={summary.balance} memo={jobMemo(job)} disclosureVisible={data.surchargePlan.disclosureVisible} audience="tech" />
      <Link className="btn secondary" to={`/jobs/${job.id}`}>Close</Link>
    </div>
  )
}
