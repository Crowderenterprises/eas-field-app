import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import QRCode from 'qrcode'
import { BRAND, PAYMENT_POLICY, normalizeZelleSettings } from '../shared/brand.ts'
import { formatWhen, money, round2 } from '../shared/format.ts'
import { buildPreviews } from '../shared/preview.ts'
import { isDnd, jobMoney } from '../shared/selectors.ts'
import type { PayLink, Payment } from '../shared/types.ts'
import { api, post } from './api.ts'
import { useData, useSave } from './data.tsx'
import { getTapToPayDriver } from './payments/tapToPay.ts'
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
  if (!job || !customer || !summary) return <div className="pad">Job not found.</div>
  const onSite = data.settings.collectOnSite
  const latest = [...data.payments].reverse().find((payment) => payment.jobId === job.id && payment.status === 'succeeded')
  const pending = data.payments.find((payment) => payment.jobId === job.id && payment.status === 'pending')
  return (
    <div className="pad stack">
      <div className="between">
        <h2>{customer.name}</h2>
        <PayChip state={summary.state} />
      </div>
      <p className="money" style={{ fontSize: '2rem', fontWeight: 750 }}>{money(summary.balance)}</p>
      <p className="muted">Balance due. Tips are extra.</p>
      {!onSite && <div className="card"><strong>Office setting: invoice link first.</strong><p className="muted">On-site tools are still here.</p></div>}
      {summary.state === 'paid' && latest && (
        <Receipt
          name={customer.name}
          lines={job.lines}
          amount={latest.amount}
          tip={latest.tip}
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
  if (payment.method === 'tap_to_pay') return 'Tap to Pay (TEST)'
  if (payment.method === 'apple_pay') return 'Apple Pay (TEST)'
  if (payment.method === 'google_pay') return 'Google Pay (TEST)'
  if (payment.method === 'zelle') return 'Zelle'
  return 'Card on pay page (TEST)'
}

function PayChoices({ jobId, linkFirst = false }: { jobId: string; linkFirst?: boolean }) {
  const tap = (
    <Link className="btn" to={`/jobs/${jobId}/tap`} data-testid="pay-tap">
      Tap to Pay
    </Link>
  )
  const link = (
    <Link className={linkFirst ? 'btn' : 'btn secondary'} to={`/jobs/${jobId}/link`} data-testid="pay-link">
      Pay link · text, email, or QR
    </Link>
  )
  const zelle = (
    <Link className="btn secondary" to={`/jobs/${jobId}/zelle`} data-testid="pay-zelle">
      Zelle
    </Link>
  )
  return (
    <div className="stack">
      {linkFirst ? link : tap}
      <p className="small muted">{linkFirst ? 'Customer pays from the invoice link. Still a test page.' : 'Contactless card, Apple Pay, or Google Pay on this phone. Practice mode.'}</p>
      {linkFirst ? tap : link}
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

export function TapFlow() {
  usePage('Tap to Pay', true)
  const { job, customer, summary } = useJob()
  const save = useSave()
  const navigate = useNavigate()
  const [step, setStep] = useState<'amount' | 'tap' | 'done' | 'declined'>('amount')
  const [amount, setAmount] = useState(summary?.balance ?? 0)
  const [tipPct, setTipPct] = useState(0)
  const [customTip, setCustomTip] = useState('')
  const [receipt, setReceipt] = useState<Payment | null>(null)
  if (!job || !customer || !summary) return <div className="pad">Job not found.</div>
  const tip = customTip !== '' ? round2(Number(customTip) || 0) : round2(amount * (tipPct / 100))
  const total = round2(amount + tip)

  async function collect(outcome: 'succeeded' | 'declined') {
    const driver = getTapToPayDriver()
    await driver.prepare({ amountCents: Math.round(amount * 100), tipCents: Math.round(tip * 100), jobId: job!.id })
    const result = await driver.collect(outcome)
    const saved = await save.run(() => save.post<{ payment: Payment }>(`/api/jobs/${job!.id}/payments/tap`, {
      outcome: result.ok ? 'succeeded' : 'declined',
      amount,
      tip,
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
          <p className="money" style={{ fontSize: '2rem', fontWeight: 750 }}>{money(total)}</p>
          <button className="btn" type="button" data-testid="tap-continue" onClick={() => setStep('tap')}>Continue</button>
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
          <Receipt name={customer.name} lines={job.lines} amount={receipt.amount} tip={receipt.tip} method="Tap to Pay (TEST)" when={formatWhen(receipt.createdAt)} reference={receipt.reference} last4={receipt.last4} />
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
  const { id, job, customer, summary } = useJob()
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
      <p className="tiny">Test pay link · nothing is sent until you record a preview</p>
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
        {copied ? 'Copied' : 'Copy test link'}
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
      {link && <Link className="btn secondary" to={`/pay/${link.token}`} data-testid="link-open">Open the test pay page</Link>}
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
}

export function PayPage() {
  const { token = '' } = useParams()
  const [view, setView] = useState<PayView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tipPct, setTipPct] = useState(0)
  const [wallet, setWallet] = useState<'apple_pay' | 'google_pay' | null>(null)
  const [pending, setPending] = useState(false)
  const [done, setDone] = useState<Payment | null>(null)

  useEffect(() => {
    api<PayView>(`/api/pay/${token}`).then(setView).catch((err: Error) => setError(err.message))
  }, [token])

  useEffect(() => {
    document.title = 'Pay Express Air'
  }, [])

  async function pay(method: 'card' | 'apple_pay' | 'google_pay', outcome: 'succeeded' | 'failed', last4 = '') {
    if (!view) return
    setPending(true)
    setError(null)
    try {
      const tip = round2(view.balance * (tipPct / 100))
      const result = await post<{ paid?: boolean; view: PayView }>(`/api/pay/${token}`, { method, outcome, tip, last4 })
      setView(result.view)
      setWallet(null)
      if (result.paid) {
        setDone({
          id: 'local',
          jobId: '',
          method,
          status: 'succeeded',
          amount: view.balance,
          tip,
          reference: 'TEST',
          brand: method,
          last4,
          createdAt: new Date().toISOString(),
          confirmedAt: null,
        })
      } else if (outcome === 'failed') {
        setError('That test card was declined. Nothing was charged.')
      }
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

  return (
    <div style={{ background: 'var(--page)', minHeight: '100dvh' }}>
      <header className="pay-top">
        <div className="logo-plate" style={{ display: 'inline-block' }}><Logo small /></div>
        <p className="tiny" style={{ marginTop: 10 }}>Test payment page</p>
        <h1 style={{ color: 'white', marginTop: 6 }}>{view.business}</h1>
        <p className="contact-line">{view.legalName}<br />{view.phone}<br />{view.email}</p>
      </header>
      <div className="pad stack" style={{ maxWidth: 520, margin: '0 auto' }}>
        <div className="card stack">
          <strong>{view.customerName}</strong>
          {view.services.map((line) => (
            <div className="between" key={line.name}><span>{line.name}</span><span className="money">{money(line.price)}</span></div>
          ))}
          <div className="between"><strong>Due now</strong><strong className="money">{money(view.balance)}</strong></div>
        </div>
        {view.held ? (
          <div className="card stack">
            <h2>Waiting on the office</h2>
            <p>A Zelle payment is already marked for this job. This page stays paused until the office confirms it or clears it.</p>
          </div>
        ) : view.balance <= 0 || done ? (
          <div className="card stack">
            <h2>Paid</h2>
            <p>This test payment is recorded on the job. No live charge was made.</p>
            <p className="muted">{BRAND.phone}</p>
          </div>
        ) : (
          <>
            <div className="chips">
              {TIPS.map((pct) => (
                <button key={pct} className={tipPct === pct ? 'chip selected' : 'chip'} type="button" onClick={() => setTipPct(pct)}>{pct === 0 ? 'No tip' : `${pct}% tip`}</button>
              ))}
            </div>
            <button className="wallet apple" type="button" onClick={() => setWallet('apple_pay')}>Apple Pay</button>
            <button className="wallet google" type="button" onClick={() => setWallet('google_pay')}>Google Pay</button>
            <CardForm pending={pending} onPay={(outcome, last4) => pay('card', outcome, last4)} />
            {error && <p className="error">{error}</p>}
          </>
        )}
        {view.balance > 0 && !view.held && !done && (
          <p className="small muted">Use 4242 4242 4242 4242 for a successful test. A number starting with 4000 declines. The full number is not saved.</p>
        )}
      </div>
      {wallet && (
        <div className="sheet-back" onClick={() => setWallet(null)}>
          <div className="sheet stack" onClick={(event) => event.stopPropagation()}>
            <h2>{wallet === 'apple_pay' ? 'Apple Pay' : 'Google Pay'}</h2>
            <p>TEST — no charge. This sheet stands in for the wallet.</p>
            <p className="money" style={{ fontSize: '1.8rem', fontWeight: 750 }}>{money(round2(view.balance * (1 + tipPct / 100)))}</p>
            <button className="btn" type="button" disabled={pending} onClick={() => pay(wallet, 'succeeded')}>
              Pay (test)
            </button>
          </div>
        </div>
      )}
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
      <strong>Card</strong>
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
