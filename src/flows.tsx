import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import QRCode from 'qrcode'
import { SURCHARGE_DISCLOSURE, creditSurchargeAmount, effectiveSurchargePercent, surchargeConfirmText, surchargeForFunding, type CardFunding } from '../shared/billing.ts'
import { BRAND, PAYMENT_POLICY, normalizeZelleSettings } from '../shared/brand.ts'
import { formatWhen, METHOD_LABEL, money, round2 } from '../shared/format.ts'
import { buildPreviews } from '../shared/preview.ts'
import { isDnd, jobMoney } from '../shared/selectors.ts'
import { PAYMENT_APP_STORE, PAYMENT_PLAY_STORE, tapLaunchTotals, type TapCardChoice } from '../shared/paymentForStripe.ts'
import { tapReference } from '../shared/tapPay.ts'
import type { PayLink, Payment } from '../shared/types.ts'
import { api, post } from './api.ts'
import { useData, useSave } from './data.tsx'
import { InvoiceDocument, type InvoiceView } from './invoice.tsx'
import { getTapToPayDriver } from './payments/tapToPay.ts'
import { SignaturePad } from './signPad.tsx'
import { StripePay } from './stripePay.tsx'
import { Logo, PayChip, Receipt, usePage } from './ui.tsx'

function useJob() {
  const { id = '' } = useParams()
  const { data } = useData()
  const job = data.jobs.find((item) => item.id === id)
  const customer = data.customers.find((item) => item.id === job?.customerId)
  const summary = job ? jobMoney(data, job) : null
  return { id, data, job, customer, summary }
}

export function PayHub() {
  usePage('Payment', true)
  const { job, customer, summary, data } = useJob()
  const [params] = useSearchParams()
  if (!job || !customer || !summary) return <div className="pad">Job not found.</div>
  const onSite = data.settings.collectOnSite
  const latest = [...data.payments].reverse().find((payment) => payment.jobId === job.id && payment.status === 'succeeded')
  const pending = data.payments.find((payment) => payment.jobId === job.id && payment.status === 'pending')
  const tapMessage = params.get('tap')
  return (
    <div className="pad stack">
      <div className="between">
        <h2>{customer.name}</h2>
        <PayChip state={summary.state} />
      </div>
      <p className="money" style={{ fontSize: '2rem', fontWeight: 750 }}>{money(summary.balance)}</p>
      <p className="muted">Balance due. Tips are extra.</p>
      <p className="small muted" data-testid="surcharge-disclosure">{SURCHARGE_DISCLOSURE}</p>
      {tapMessage && <p className="error" data-testid="tap-return-message">{tapMessage}</p>}
      {!onSite && <div className="card"><strong>Office setting: invoice link first.</strong><p className="muted">On-site tools are still here.</p></div>}
      {data.invoices.filter((invoice) => invoice.jobId === job.id).map((invoice) => (
        <Link key={invoice.id} className="btn secondary" to={`/invoices/${invoice.id}`}>Open invoice</Link>
      ))}
      {job.status === 'completed' && job.source !== 'mister_brush' && (
        <a className="btn secondary" href={data.settings.reviewUrl} target="_blank" rel="noreferrer">Leave us a review</a>
      )}
      {summary.state === 'paid' && latest && (
        <Receipt
          name={customer.name}
          lines={job.lines}
          amount={latest.amount}
          tip={latest.tip}
          surcharge={round2(latest.surcharge - (latest.surchargeRefunded ?? 0))}
          surchargePercent={latest.surchargePercent}
          method={methodName(latest)}
          when={formatWhen(latest.createdAt)}
          reference={latest.reference}
          last4={latest.last4}
        />
      )}
      {pending && <PendingCard payment={pending} />}
      {summary.balance > 0 && !pending && (
        <>
          {onSite ? <PayChoices jobId={job.id} /> : <PayChoices jobId={job.id} linkFirst />}
          <p className="small muted">{PAYMENT_POLICY}</p>
        </>
      )}
    </div>
  )
}

function methodName(payment: Payment): string {
  return METHOD_LABEL[payment.method] ?? 'Card on pay page (TEST)'
}

function PayChoices({ jobId, linkFirst = false }: { jobId: string; linkFirst?: boolean }) {
  const { data } = useData()
  const dashboard = data.settings.tapToPayProvider === 'stripe_dashboard'
  const stripeTap = (
    <Link className="btn tap-launch" to={`/jobs/${jobId}/tap-stripe`} data-testid="pay-tap-stripe">
      Tap to Pay
    </Link>
  )
  const tap = (
    <Link className="btn secondary" to={`/jobs/${jobId}/tap`} data-testid="pay-tap">
      Practice Tap to Pay
    </Link>
  )
  const link = (
    <Link className={linkFirst ? 'btn' : 'btn secondary'} to={`/jobs/${jobId}/link`} data-testid="pay-link">
      Payment link
    </Link>
  )
  const zelle = (
    <Link className="btn secondary" to={`/jobs/${jobId}/zelle`} data-testid="pay-zelle">
      Zelle
    </Link>
  )
  return (
    <div className="stack">
      {linkFirst ? link : stripeTap}
      <p className="small muted">{linkFirst ? 'Customer opens the link. Pay over time with Affirm or Klarna. Zelle stays available. Still a test page.' : dashboard ? 'Opens the Stripe Dashboard steps for this job.' : 'Opens Payment for Stripe. The job is marked paid only after Stripe confirms the charge.'}</p>
      {linkFirst ? stripeTap : link}
      {tap}
      <p className="small muted">Practice Tap to Pay stays on this phone. It does not use the Stripe app.</p>
      {zelle}
      <p className="small muted">Zelle stays pending until the office checks the bank.</p>
    </div>
  )
}

function PendingCard({ payment }: { payment: Payment }) {
  const save = useSave()
  return (
    <section className="card stack">
      <strong>Zelle is waiting on the bank.</strong>
      <p>{money(payment.amount + payment.tip)} · {payment.reference}</p>
      <p className="muted">The office confirms the deposit before this counts as paid.</p>
      {save.error && <p className="error">{save.error}</p>}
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

function DashboardTapFlow() {
  const { job, customer, summary, data } = useJob()
  const [card, setCard] = useState<'debit' | 'credit'>('debit')
  if (!job || !customer || !summary) return <div className="pad">Job not found.</div>
  const fee = creditSurchargeAmount(summary.balance, 'tap', data.surchargePlan)
  const percent = effectiveSurchargePercent(summary.balance, fee)
  const debitAmount = summary.balance
  const creditAmount = round2(summary.balance + fee)
  const enter = card === 'credit' ? creditAmount : debitAmount
  const reference = tapReference(job.id)
  return (
    <div className="pad stack">
      <h2>{customer.name}</h2>
      <p className="muted">Enter this total in the Stripe Dashboard app. Debit and prepaid cards use the balance. A credit card uses the balance plus the processing-cost surcharge, capped at 3%.</p>
      <p className="small muted">{SURCHARGE_DISCLOSURE}</p>
      <div className="btn-row">
        <button className={card === 'debit' ? 'btn' : 'btn secondary'} type="button" onClick={() => setCard('debit')}>Debit or prepaid</button>
        <button className={card === 'credit' ? 'btn' : 'btn secondary'} type="button" onClick={() => setCard('credit')}>Credit card</button>
      </div>
      <section className="card stack">
        <p className="muted">Amount to enter</p>
        <p className="money" data-testid="tap-stripe-amount" style={{ fontSize: '2rem', fontWeight: 750 }}>{money(enter)}</p>
        <p>Debit or prepaid: <strong>{money(debitAmount)}</strong></p>
        <p>Credit card, including the surcharge: <strong>{money(creditAmount)}</strong></p>
        {fee > 0 && <p data-testid="tap-surcharge-confirm">{surchargeConfirmText(fee, percent)}</p>}
        {fee <= 0 && <p className="muted">The card fee is off, so both amounts are the balance.</p>}
      </section>
      <section className="card stack">
        <p className="muted">Job reference</p>
        <p data-testid="tap-stripe-ref" style={{ fontSize: '1.4rem', fontWeight: 750 }}>{reference}</p>
        <p className="muted">Put this in the Stripe app description or note so the payment can match this job.</p>
      </section>
      <DashboardTapSteps amount={enter} reference={reference} />
      <Link className="btn secondary" to={`/jobs/${job.id}/pay`}>Back to payment</Link>
    </div>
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
  const tip = round2(summary.balance * (tipPct / 100))
  const choice = cardChoice ?? 'unknown'
  const totals = tapLaunchTotals(summary.balance, tip, choice, data.surchargePlan)
  const feePercent = effectiveSurchargePercent(summary.balance, totals.fee)
  const reference = tapReference(job.id)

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
          <p className="muted">{SURCHARGE_DISCLOSURE}</p>
          <p className="muted">A credit card adds the processing-cost surcharge, capped at 3%. Debit, prepaid, or skip uses the balance. If the card turns out to be debit or prepaid, the surcharge is refunded.</p>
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
            {totals.fee > 0 && <p data-testid="tap-surcharge-confirm">{surchargeConfirmText(totals.fee, feePercent)}</p>}
            <p className="small muted">{reference}</p>
          </section>
          {save.error && <p className="error">{save.error}</p>}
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

export function TapStripeFlow() {
  usePage('Tap to Pay', true)
  const { data } = useJob()
  if (data.settings.tapToPayProvider === 'stripe_dashboard') return <DashboardTapFlow />
  return <PaymentForStripeTap />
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
  const tip = customTip !== '' ? round2(Number(customTip) || 0) : round2(amount * (tipPct / 100))
  const surcharge = funding ? surchargeForFunding(amount, funding, 'tap', data.surchargePlan) : 0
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
            <input inputMode="decimal" value={amount} onChange={(event) => setAmount(Number(event.target.value))} />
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
          {funding === 'credit' && surcharge > 0 && <p data-testid="tap-surcharge-confirm">{surchargeConfirmText(surcharge, effectiveSurchargePercent(amount, surcharge))}</p>}
          {funding && funding !== 'credit' && <p className="muted">No card fee on a debit or prepaid card.</p>}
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
          {save.error && <p className="error">{save.error}</p>}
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
          <Receipt name={customer.name} lines={job.lines} amount={receipt.amount} tip={receipt.tip} surcharge={round2(receipt.surcharge - (receipt.surchargeRefunded ?? 0))} surchargePercent={receipt.surchargePercent} method="Tap to Pay (TEST)" when={formatWhen(receipt.createdAt)} reference={receipt.reference} last4={receipt.last4} />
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
  const save = useSave()
  const [link, setLink] = useState<PayLink | null>(null)
  const [qr, setQr] = useState('')
  const [channel, setChannel] = useState<'sms' | 'email'>('sms')
  const [copied, setCopied] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    let cancel = false
    post<PayLink>(`/api/jobs/${id}/links`)
      .then((next) => { if (!cancel) setLink(next) })
      .catch((err: Error) => { if (!cancel) setLoadError(err.message) })
    return () => { cancel = true }
  }, [id])

  const url = link ? `${window.location.origin}/pay/${link.token}` : ''
  useEffect(() => {
    if (!url) return
    void QRCode.toDataURL(url, { margin: 1, width: 280, color: { dark: '#1B354B', light: '#FFFFFF' } }).then(setQr)
  }, [url])

  if (!job || !customer || !summary) return <div className="pad">Job not found.</div>
  const dnd = isDnd(job)
  const preview = url ? buildPreviews(summary.balance, url) : null

  return (
    <div className="pad stack">
      <p className="tiny">Payment link · Pay over time with Affirm or Klarna. Zelle stays available.</p>
      {summary.balance >= (data.settings.payOverTimeMinimum ?? 500) && <p className="badge" data-testid="pay-over-time">Pay over time available</p>}
      <p className="small muted">The customer opens this link. This app does not text or email them.</p>
      <p className="small muted" data-testid="surcharge-disclosure">{SURCHARGE_DISCLOSURE}</p>
      {loadError && <p className="error">{loadError}</p>}
      {qr && <img className="qr" src={qr} alt="QR code for the test pay page" />}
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
          <p>Mister Brush jobs are do-not-disturb. They can still pay on this phone.</p>
        </div>
      ) : (
        <>
          <div className="seg">
            <button type="button" className={channel === 'sms' ? 'active' : ''} onClick={() => setChannel('sms')}>Text</button>
            <button type="button" className={channel === 'email' ? 'active' : ''} onClick={() => setChannel('email')}>Email</button>
          </div>
          {preview && <pre className="preview">{channel === 'sms' ? preview.sms : `From: ${preview.emailFrom}\nSubject: ${preview.emailSubject}\n\n${preview.emailBody}`}</pre>}
          {save.error && <p className="error">{save.error}</p>}
          <button
            className="btn"
            type="button"
            data-testid="link-send"
            disabled={!link || save.pending}
            onClick={() => link && save.run(() => save.post(`/api/links/${link.token}/sent`, { via: channel }))}
          >
            Record demo {channel === 'sms' ? 'text' : 'email'}
          </button>
          {link?.sentAt && <p className="muted">A demo send was recorded. Nothing left this phone.</p>}
        </>
      )}
      {link && <Link className="btn secondary" to={`/pay/${link.token}`} data-testid="link-open">Open the pay page</Link>}
      <p className="small muted">{BRAND.phone} · {BRAND.email}</p>
    </div>
  )
}

export function ZelleFlow() {
  usePage('Zelle', true)
  const { job, summary, data } = useJob()
  const save = useSave()
  const navigate = useNavigate()
  const [amount, setAmount] = useState(summary?.balance ?? 0)
  const [tip, setTip] = useState(0)
  if (!job || !summary) return <div className="pad">Job not found.</div>
  const total = round2(Number(amount) + Number(tip))
  const payTo = { ...data.settings }
  normalizeZelleSettings(payTo)
  return (
    <form
      className="pad stack"
      onSubmit={(event) => {
        event.preventDefault()
        void save.run(() => save.post(`/api/jobs/${job.id}/payments/zelle`, { amount: Number(amount), tip: Number(tip) })).then((result) => {
          if (result) navigate(`/jobs/${job.id}/pay`)
        })
      }}
    >
      <p className="tiny">Pending until the office checks the bank</p>
      <section className="zelle-pay">
        <p className="tiny">Send with Zelle</p>
        <strong className="zelle-name" data-testid="zelle-name">{payTo.zelleName}</strong>
        <p className="zelle-tag">
          <span className="tiny">Zelle tag</span>
          <span data-testid="zelle-tag">{payTo.zelleContact}</span>
        </p>
        <img
          className="zelle-qr"
          src="/zelle-qr.png"
          width={680}
          height={680}
          alt={`Zelle code for ${payTo.zelleName}, tag ${payTo.zelleContact}`}
          data-testid="zelle-qr"
        />
        <img className="zelle-mark" src="/zelle-mark.png" alt="Zelle" />
        <p className="small">{payTo.zelleMemo}</p>
      </section>
      <label className="field">Job amount
        <input inputMode="decimal" value={amount} onChange={(event) => setAmount(Number(event.target.value))} />
      </label>
      <label className="field">Tip, if any
        <input inputMode="decimal" value={tip} onChange={(event) => setTip(Number(event.target.value))} />
      </label>
      <p>Ask the customer to send <strong className="money">{money(total)}</strong>. The tip is included in that total.</p>
      {save.error && <p className="error">{save.error}</p>}
      <button className="btn" type="submit" disabled={save.pending} data-testid="zelle-submit">Mark Zelle pending</button>
      <p className="small muted">{PAYMENT_POLICY}</p>
    </form>
  )
}

type PayChoice = 'card' | 'apple_pay' | 'google_pay' | 'affirm' | 'klarna' | 'amazon_pay' | 'link'

type PayView = {
  customerName: string
  services: { name: string; price: number }[]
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
  signatureName?: string
  surchargePercent?: number
  surchargeEnabled?: boolean
  creditSurcharge?: number
  payOverTime?: boolean
  invoiceId?: string | null
  stripe?: { mode: 'local' | 'stripe_test'; liveCharges: false; publishableKey?: string }
  zelle?: { name: string; tag: string; memo: string }
}

const LATER_METHODS: { method: PayChoice; label: string }[] = [
  { method: 'affirm', label: 'Affirm (test)' },
  { method: 'klarna', label: 'Klarna (test)' },
  { method: 'amazon_pay', label: 'Amazon Pay (test)' },
  { method: 'link', label: 'Link (test)' },
]

export function PayPage() {
  const { token = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const [view, setView] = useState<PayView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tipPct, setTipPct] = useState(0)
  const [choice, setChoice] = useState<PayChoice | 'stripe' | null>(null)
  const [funding, setFunding] = useState<CardFunding | null>(null)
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
    if (checkout !== 'success' || !sessionId.startsWith('cs_test_')) return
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
    return view ? round2(view.balance * (tipPct / 100)) : 0
  }

  function cardTotals(nextFunding: CardFunding | 'non_card') {
    if (!view) return { surcharge: 0, tip: 0, total: 0 }
    const tip = tipAmount()
    const surcharge = nextFunding === 'credit' ? (view.creditSurcharge ?? 0) : 0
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
      else if (outcome === 'failed') setError('That test card was declined. Nothing was charged.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record the test payment.')
    } finally {
      setPending(false)
    }
  }

  if (error && !view) {
    return <div className="welcome"><div className="welcome-inner"><Logo /><p className="error">{error}</p></div></div>
  }
  if (!view) return <div className="welcome"><div className="welcome-inner"><Logo /><p>Loading the invoice…</p></div></div>

  const signed = Boolean(view.signed)
  const cardFunding = choice === 'card' || choice === 'apple_pay' || choice === 'google_pay' ? funding : 'non_card'
  const totals = cardTotals(cardFunding ?? 'unknown')

  return (
    <div style={{ background: 'var(--page)', minHeight: '100dvh' }}>
      <header className="pay-top">
        <Logo small />
        <p className="tiny" style={{ marginTop: 10 }}>Test payment page</p>
        <h1 style={{ color: 'white', marginTop: 6 }}>{view.business}</h1>
        <p className="contact-line">{view.legalName}<br />{view.phone}<br />{view.email}</p>
        <p className="small" data-testid="surcharge-disclosure" style={{ marginTop: 10 }}>{SURCHARGE_DISCLOSURE}</p>
      </header>
      <div className="pad stack" style={{ maxWidth: 520, margin: '0 auto' }}>
        <div className="card stack">
          <strong>{view.customerName}</strong>
          {view.services.map((line) => (
            <div className="between" key={line.name}><span>{line.name}</span><span className="money">{money(line.price)}</span></div>
          ))}
          <div className="between"><strong>Due now</strong><strong className="money">{money(view.balance)}</strong></div>
          {view.payOverTime && <p className="badge" data-testid="pay-over-time">Pay over time available</p>}
        </div>
        {view.held ? (
          <div className="card stack">
            <h2>{view.pendingMethod === 'zelle' ? 'Waiting on the office' : 'Payment processing'}</h2>
            <p>{view.pendingMethod === 'zelle'
              ? 'A Zelle payment is already marked for this job. This page stays paused until the office confirms it or clears it.'
              : 'This payment is processing. The invoice is ready after it settles.'}</p>
          </div>
        ) : view.balance <= 0 || done ? (
          <div className="stack">
            <div className="card stack">
              <h2>Paid</h2>
              <p>This test payment is recorded on the job. No live charge was made.</p>
              <p className="muted">{BRAND.phone}</p>
            </div>
            {invoice && <InvoiceDocument invoice={invoice} />}
          </div>
        ) : !signed ? (
          <section className="card stack" data-testid="sign-before-pay">
            <h2>Sign before you pay</h2>
            <p>Sign with a finger or the mouse, then type your name. Payment options stay off until this is saved.</p>
            <SignaturePad onChange={setSignData} />
            <label className="field">Type your name
              <input value={signName} onChange={(event) => setSignName(event.target.value)} autoComplete="name" />
            </label>
            <button className="btn" type="button" data-testid="save-signature" disabled={pending || !signName.trim() || !signData.startsWith('data:image/')} onClick={() => void sign()}>
              Save signature
            </button>
            <button className="btn secondary" type="button" disabled>Pay over time with Affirm or Klarna</button>
            <button className="btn secondary" type="button" disabled>Zelle</button>
            {error && <p className="error">{error}</p>}
          </section>
        ) : (
          <>
            <p className="muted">Signed by {view.signatureName}.</p>
            <p data-testid="pay-methods-copy">Pay over time with Affirm or Klarna.</p>
            <div className="chips">
              {TIPS.map((pct) => (
                <button key={pct} className={tipPct === pct ? 'chip selected' : 'chip'} type="button" onClick={() => setTipPct(pct)}>{pct === 0 ? 'No tip' : `${pct}% tip`}</button>
              ))}
            </div>
            {view.stripe?.mode === 'stripe_test' && view.stripe.publishableKey ? (
              <StripePay
                token={token}
                publishableKey={view.stripe.publishableKey}
                tip={tipAmount()}
                view={view}
                onPaid={() => { setDone(true); void loadInvoice(); void api<PayView>(`/api/pay/${token}`).then(setView) }}
                onProcessing={() => { setNotice('This payment is processing. The invoice is ready after it settles.'); void api<PayView>(`/api/pay/${token}`).then(setView) }}
              />
            ) : (
              <>
                <button className="btn" type="button" data-testid="choose-card" onClick={() => { setChoice('card'); setFunding(null) }}>Card (credit/debit)</button>
                <button className="wallet apple" type="button" data-testid="wallet-apple" onClick={() => { setChoice('apple_pay'); setFunding(null) }}>Apple Pay (test)</button>
                <button className="wallet google" type="button" data-testid="wallet-google" onClick={() => { setChoice('google_pay'); setFunding(null) }}>Google Pay (test)</button>
              </>
            )}
            {choice && choice !== 'card' && choice !== 'stripe' && (
              <section className="card stack">
                {(choice === 'apple_pay' || choice === 'google_pay') && (
                  <div className="chips">
                    <button type="button" className={funding === 'credit' ? 'chip selected' : 'chip'} onClick={() => setFunding('credit')}>Credit card</button>
                    <button type="button" className={funding === 'debit' ? 'chip selected' : 'chip'} onClick={() => setFunding('debit')}>Debit card</button>
                    <button type="button" className={funding === 'prepaid' ? 'chip selected' : 'chip'} onClick={() => setFunding('prepaid')}>Prepaid card</button>
                  </div>
                )}
                <div className="between"><span>Job amount</span><span className="money">{money(view.balance)}</span></div>
                {totals.surcharge > 0 && (
                  <div className="between" data-testid="card-surcharge"><span>{surchargeConfirmText(totals.surcharge, view.surchargePercent ?? 0)}</span><span className="money">{money(totals.surcharge)}</span></div>
                )}
                <div className="between"><span>Tip</span><span className="money">{money(totals.tip)}</span></div>
                <div className="between"><strong>Total to pay</strong><strong className="money">{money(totals.total)}</strong></div>
                <p className="small muted">The fee is on a credit card only, and only on the job balance. Debit, prepaid, and pay-over-time methods have no fee. Tips are not charged a fee.</p>
                <button className="btn" type="button" disabled={pending || ((choice === 'apple_pay' || choice === 'google_pay') && !funding)} onClick={() => void pay(choice, 'succeeded', '', funding ?? undefined)}>Pay (test)</button>
              </section>
            )}
            {choice === 'card' && (
              <>
                <div className="chips">
                  <button type="button" className={funding === 'credit' ? 'chip selected' : 'chip'} data-testid="funding-credit" onClick={() => setFunding('credit')}>Credit card</button>
                  <button type="button" className={funding === 'debit' ? 'chip selected' : 'chip'} data-testid="funding-debit" onClick={() => setFunding('debit')}>Debit card</button>
                  <button type="button" className={funding === 'prepaid' ? 'chip selected' : 'chip'} data-testid="funding-prepaid" onClick={() => setFunding('prepaid')}>Prepaid card</button>
                </div>
                {funding && (
                  <section className="card stack">
                    <div className="between"><span>Job amount</span><span className="money">{money(view.balance)}</span></div>
                    {totals.surcharge > 0 && (
                      <div className="between" data-testid="card-surcharge"><span>{surchargeConfirmText(totals.surcharge, view.surchargePercent ?? 0)}</span><span className="money">{money(totals.surcharge)}</span></div>
                    )}
                    <div className="between"><span>Tip</span><span className="money">{money(totals.tip)}</span></div>
                    <div className="between"><strong>Total to pay</strong><strong className="money">{money(totals.total)}</strong></div>
                    <p className="small muted">The fee is shown before you confirm. Debit and prepaid cards have no fee. Tips are not charged a fee.</p>
                  </section>
                )}
                {funding && <CardForm pending={pending} onPay={(outcome, last4) => pay('card', outcome, last4, funding)} />}
              </>
            )}
            {view.zelle && (
              <section className="zelle-pay" data-testid="pay-zelle">
                <p className="tiny">Zelle — no card surcharge</p>
                <strong className="zelle-name">{view.zelle.name}</strong>
                <p className="zelle-tag">
                  <span className="tiny">Zelle tag</span>
                  <span>{view.zelle.tag}</span>
                </p>
                <img className="zelle-qr" src="/zelle-qr.png" width={680} height={680} alt={`Zelle code for ${view.zelle.name}, tag ${view.zelle.tag}`} />
                <img className="zelle-mark" src="/zelle-mark.png" alt="Zelle" />
                <p className="small">{view.zelle.memo}</p>
                <p>Zelle total <strong className="money">{money(round2(view.balance + tipAmount()))}</strong></p>
                <button className="btn" type="button" disabled={pending} data-testid="pay-zelle-sent" onClick={() => void pay('zelle', 'succeeded')}>
                  I sent this with Zelle
                </button>
              </section>
            )}
            {!(view.stripe?.mode === 'stripe_test' && view.stripe.publishableKey) && LATER_METHODS.map((item) => (
              <button key={item.method} className="btn secondary" type="button" data-testid={`pay-${item.method}`} onClick={() => { setChoice(item.method); setFunding(null) }}>{item.label}</button>
            ))}
            <p className="small muted">
              {view.stripe?.mode === 'stripe_test'
                ? 'Stripe test mode. Card, Apple Pay, Google Pay, Affirm, Klarna, Amazon Pay, and Link are offered in that order. A live card is not charged. Checks are not accepted.'
                : 'These are test buttons until a Stripe test key is connected. Use 4242 4242 4242 4242 for a successful test. A number starting with 4000 declines. The full number is not saved. Checks are not accepted.'}
            </p>
            {notice && <p>{notice}</p>}
            {error && <p className="error">{error}</p>}
          </>
        )}
      </div>
    </div>
  )
}

function CardForm({ pending, onPay }: { pending: boolean; onPay: (outcome: 'succeeded' | 'failed', last4: string) => void }) {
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
        setNumber('')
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
      <button className="btn" type="submit" disabled={pending} data-testid="card-pay">Pay with card (test)</button>
    </form>
  )
}
