import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BRAND, PAYMENT_POLICY } from '../shared/brand.ts'
import { directionLinks, elapsedLabel, formatAddress, formatDay, formatTime, formatWhen, money, nyDateISO } from '../shared/format.ts'
import { payOverTimeAvailable } from '../shared/billing.ts'
import { payModeLabel } from '../shared/payRules.ts'
import { isDnd, jobMoney, openShift, techStatement } from '../shared/selectors.ts'
import type { CatalogItem, Job } from '../shared/types.ts'
import { api, post } from './api.ts'
import { useData, useSave } from './data.tsx'
import { useSession } from './session.tsx'
import { takeTapTestReturn } from './tapTest.tsx'
import { ThemeSwitch } from './theme.tsx'
import { SignaturePad } from './signPad.tsx'
import { ContactLine, Logo, PayChip, usePage } from './ui.tsx'

function recordId(value: unknown): string {
  if (typeof value === 'object' && value !== null && 'id' in value) {
    const id = value.id
    return typeof id === 'string' ? id : ''
  }
  return ''
}

const BOUNDS = { north: 33.98, south: 33.62, west: -84.56, east: -84.25 }

export function RoutePage() {
  usePage('Route')
  const { data } = useData()
  const { session } = useSession()
  const [techId, setTechId] = useState(session?.role === 'technician' ? session.techId : 'all')
  const stops = data.jobs
    .filter((job) => job.date === data.today && (techId === 'all' || job.techId === techId))
    .sort((a, b) => a.start.localeCompare(b.start))

  return (
    <div className="pad stack">
      <div className="chips">
        {session?.role !== 'technician' && (
          <button type="button" className="chip" onClick={() => setTechId('all')}>All</button>
        )}
        {data.techs.map((tech) => (
          <button key={tech.id} type="button" className={techId === tech.id ? 'chip selected' : 'chip'} onClick={() => setTechId(tech.id)}>{tech.name.split(' ')[0]}</button>
        ))}
      </div>
      {stops.length === 0 ? (
        <div className="card"><h2>No stops today.</h2><p className="muted">When jobs are on the board, they show up here in appointment order.</p></div>
      ) : (
        <>
          <DayMap jobs={stops} />
          <p className="small muted">Sample map. Straight-line order by appointment time, not live traffic.</p>
          {stops.map((job, index) => {
            const customer = data.customers.find((item) => item.id === job.customerId)
            if (!customer) return null
            const links = directionLinks(formatAddress(customer))
            return (
              <article key={job.id} className="card stack" id={`stop-${job.id}`}>
                <div className="between">
                  <strong>{index + 1}. {customer.name}</strong>
                  <span>{formatTime(job.start)}</span>
                </div>
                <p className="muted">{customer.neighborhood}</p>
                <div className="dir-grid">
                  <a href={links.google} target="_blank" rel="noreferrer">Google</a>
                  <a href={links.apple} target="_blank" rel="noreferrer">Apple</a>
                  <a href={links.waze} target="_blank" rel="noreferrer">Waze</a>
                </div>
              </article>
            )
          })}
        </>
      )}
    </div>
  )
}

function DayMap({ jobs }: { jobs: Job[] }) {
  const { data } = useData()
  const points = jobs.map((job, index) => {
    const customer = data.customers.find((item) => item.id === job.customerId)
    const lat = customer?.lat ?? 33.75
    const lng = customer?.lng ?? -84.39
    const x = ((lng - BOUNDS.west) / (BOUNDS.east - BOUNDS.west)) * 320 + 20
    const y = ((BOUNDS.north - lat) / (BOUNDS.north - BOUNDS.south)) * 220 + 16
    return { id: job.id, x, y, n: index + 1, name: customer?.name ?? '' }
  })
  const line = points.map((point) => `${point.x},${point.y}`).join(' ')
  return (
    <svg className="map" viewBox="0 0 360 260" role="img" aria-label="Sample map of today's stops">
      <rect width="360" height="260" fill="#f0f8fa" />
      <text x="16" y="22" fill="#526879" fontSize="12">Atlanta sample</text>
      {points.length > 1 && <polyline points={line} fill="none" stroke="#247C7B" strokeWidth="2" />}
      {points.map((point) => (
        <g key={point.id}>
          <circle cx={point.x} cy={point.y} r="12" fill="#1B354B" />
          <text x={point.x} y={point.y + 4} textAnchor="middle" fill="white" fontSize="11" fontWeight="700">{point.n}</text>
        </g>
      ))}
    </svg>
  )
}

export function ClockPage() {
  usePage('Clock')
  const { data } = useData()
  const { session } = useSession()
  const save = useSave()
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [])
  if (session?.role !== 'technician') {
    return <div className="pad stack"><h1>Clock is for a technician.</h1><p className="muted">Switch to Marcus, Alicia, or Devin to clock in.</p></div>
  }
  const shift = openShift(data, session.techId)
  const history = data.timeEntries.filter((entry) => entry.techId === session.techId).slice().reverse()
  return (
    <div className="pad stack">
      <section className="card stack">
        <p className="tiny">{session.name}</p>
        <h2>{shift ? 'On the clock' : 'Off the clock'}</h2>
        <p className="money" style={{ fontSize: '2rem', fontWeight: 750 }}>{shift ? elapsedLabel(shift.inAt, null, now) : '0h 00m'}</p>
        {save.error && <p className="error">{save.error}</p>}
        <button
          className="btn"
          type="button"
          data-testid="clock-action"
          disabled={save.pending}
          onClick={() => save.run(() => save.post('/api/clock', { techId: session.techId, action: shift ? 'out' : 'in' }))}
        >
          {shift ? 'Clock out' : 'Clock in'}
        </button>
      </section>
      <h2>Recent</h2>
      {history.map((entry) => (
        <div key={entry.id} className="between card">
          <span>{formatDay(nyDateISO(new Date(entry.inAt)))}</span>
          <span>{elapsedLabel(entry.inAt, entry.outAt, now)}</span>
        </div>
      ))}
    </div>
  )
}

export function MoneyPage() {
  usePage('Money')
  const { session } = useSession()
  const { data } = useData()
  if (session?.role === 'technician') return <Statement techId={session.techId} />
  return (
    <div className="pad stack">
      <h2>Tech balances</h2>
      {data.techs.map((tech) => {
        const statement = techStatement(data, tech.id)
        return (
          <Link key={tech.id} to={`/office/techs/${tech.id}`} className="card">
            <div className="between"><strong>{tech.name}</strong><span className="money">{money(statement?.balance ?? 0)}</span></div>
            <p className="muted">{payModeLabel(tech.payMode)} · {tech.payMode === 'flat' ? 'flat pay' : `${Math.round(tech.commissionRate * 100)}%`}</p>
          </Link>
        )
      })}
    </div>
  )
}

export function Statement({ techId, allowPayout = false }: { techId: string; allowPayout?: boolean }) {
  const { data } = useData()
  const save = useSave()
  const [amount, setAmount] = useState(50)
  const statement = techStatement(data, techId)
  if (!statement) return <div className="pad">Technician not found.</div>
  return (
    <div className="stack" style={{ marginTop: 12 }}>
      <section className="card stack">
        <p className="tiny">{statement.tech.name}</p>
        <p className="muted">Balance · commission earned minus sample payouts</p>
        <p className="money" style={{ fontSize: '2.2rem', fontWeight: 750 }}>{money(statement.balance)}</p>
        <div className="between"><span>Earned</span><span className="money">{money(statement.earned)}</span></div>
        <div className="between"><span>Tips collected</span><span className="money">{money(statement.tips)}</span></div>
        <div className="between"><span>Tip pay for this tech</span><span className="money">{money(statement.tipPay ?? 0)}</span></div>
        <p className="small muted">This summary is only for this technician. A later pay-rule change does not rewrite a completed job.</p>
        <div className="between"><span>Sample payouts</span><span className="money">{money(statement.paidOut)}</span></div>
        <p className="small muted">{payModeLabel(statement.tech.payMode)}. Tips go 100% to this technician and stay out of the commission balance. Mister Brush jobs pay commission on Express Air’s half only.</p>
      </section>
      {statement.lines.map((line) => {
        const customer = data.customers.find((item) => item.id === line.customerId)
        return (
          <article key={line.paymentId} className="card">
            <div className="between"><strong>{customer?.name}</strong><span className="money">{money(line.commission)}</span></div>
            <p className="muted">{formatDay(line.date, false)} · collected {money(line.amount)}{line.partner ? ` · partner ${money(line.partner)}` : ''}</p>
            <p className="small muted">{line.calculation}</p>
          </article>
        )
      })}
      {statement.lines.length === 0 && <p className="muted">No paid jobs for this tech yet.</p>}
      {allowPayout && (
        <form
          className="card stack"
          onSubmit={(event) => {
            event.preventDefault()
            void save.run(() => save.post('/api/payouts', { techId, amount }))
          }}
        >
          <h2>Record a sample payout</h2>
          <p className="muted">Not a real transfer.</p>
          <input inputMode="decimal" value={amount} onChange={(event) => setAmount(Number(event.target.value))} />
          {save.error && <p className="error">{save.error}</p>}
          <button className="btn" type="submit" disabled={save.pending}>Record payout</button>
        </form>
      )}
    </div>
  )
}

export function MorePage() {
  usePage('More')
  const { data } = useData()
  const { session } = useSession()
  return (
    <div className="pad stack">
      <section className="card stack">
        <strong>{session?.name}</strong>
        <p className="muted">{session?.role === 'technician' ? 'Technician' : session?.role === 'office' ? 'Office' : 'Owner'}</p>
        <p>{data.settings.collectOnSite ? 'On-site payment is on.' : 'Invoice link is the first payment step.'}</p>
        <p className="small">{PAYMENT_POLICY}</p>
      </section>
      <section className="card stack">
        <strong>Appearance</strong>
        <ThemeSwitch />
      </section>
      <Link className="card" to="/money">My money</Link>
      <Link className="card" to="/prices">Price list</Link>
      {session?.role !== 'technician' && <Link className="card" to="/office">Open the office board</Link>}
      <ContactLine />
    </div>
  )
}

export function CustomerPage() {
  usePage('Customer', true)
  const { id = '' } = useParams()
  const { data } = useData()
  const customer = data.customers.find((item) => item.id === id)
  if (!customer) return <div className="pad">Customer not found.</div>
  const jobs = data.jobs.filter((job) => job.customerId === id).sort((a, b) => b.date.localeCompare(a.date))
  const estimates = data.estimates.filter((estimate) => estimate.customerId === id)
  return (
    <div className="pad stack">
      <h2>{customer.name}</h2>
      <p className="muted">{customer.notes}</p>
      <p>{customer.phone}</p>
      <p>{formatAddress(customer)}</p>
      <Link className="btn" to={`/estimates/new?customer=${customer.id}`}>New estimate</Link>
      <h2>Jobs</h2>
      {jobs.length === 0 && <p className="muted">No jobs yet.</p>}
      {jobs.map((job) => {
        const summary = jobMoney(data, job)
        return (
          <Link key={job.id} to={`/jobs/${job.id}`} className="card">
            <div className="between"><span>{formatDay(job.date, false)}</span><PayChip state={summary.state} /></div>
            <p>{job.lines.map((line) => line.name).join(', ')}</p>
            {isDnd(job) && <p className="small">Mister Brush - do not text</p>}
          </Link>
        )
      })}
      <h2>Estimates</h2>
      {estimates.map((estimate) => (
        <Link key={estimate.id} to={`/estimates/${estimate.id}`} className="card">
          <strong>{estimate.status === 'signed' ? 'Signed' : 'Draft'}</strong>
          <p className="money">{money(estimate.lines.reduce((sum, line) => sum + line.price, 0))}</p>
        </Link>
      ))}
    </div>
  )
}

export function EstimatePage() {
  usePage('Estimate', true)
  const { id = 'new' } = useParams()
  const [params] = useSearchParams()
  const { data } = useData()
  const { session } = useSession()
  const save = useSave()
  const navigate = useNavigate()
  const existing = data.estimates.find((estimate) => estimate.id === id)
  const job = data.jobs.find((item) => item.id === params.get('job'))
  const customerId = existing?.customerId || params.get('customer') || job?.customerId || ''
  const customer = data.customers.find((item) => item.id === customerId)
  const [lines, setLines] = useState(existing?.lines ?? job?.lines.map((line) => ({ name: line.name, price: line.price })) ?? [])
  const [note, setNote] = useState(existing?.note ?? '')
  const [name, setName] = useState(existing?.signatureName || customer?.name || '')
  const [agreed, setAgreed] = useState(false)
  const [signature, setSignature] = useState(existing?.signatureDataUrl ?? '')
  const total = lines.reduce((sum, line) => sum + Number(line.price || 0), 0)

  async function saveDraft() {
    const payload = { customerId, techId: session?.techId || existing?.techId || null, lines, note }
    const result = await save.run(() =>
      existing
        ? save.patch<{ id: string }>(`/api/estimates/${existing.id}`, payload)
        : save.post<{ id: string }>('/api/estimates', payload),
    )
    const createdId = recordId(result)
    if (createdId && !existing) navigate(`/estimates/${createdId}`)
    return result
  }

  return (
    <div className="pad stack">
      <section className="card stack">
        <Logo small />
        <strong>{BRAND.name}</strong>
        <ContactLine />
        <h2>{customer?.name ?? 'Pick a customer from their history'}</h2>
        {lines.map((line, index) => (
          <div key={`${line.name}-${index}`} className="between">
            <span>{line.name}</span>
            <input style={{ maxWidth: 110 }} inputMode="decimal" value={line.price} disabled={existing?.status === 'signed'} onChange={(event) => setLines(lines.map((item, i) => i === index ? { ...item, price: Number(event.target.value) } : item))} />
          </div>
        ))}
        {existing?.status !== 'signed' && (
          <select
            value=""
            onChange={(event) => {
              const item = data.catalog.find((entry) => entry.id === event.target.value)
              if (item) setLines([...lines, { name: item.name, price: item.price }])
            }}
          >
            <option value="">Add a service</option>
            {data.catalog.filter((item) => item.active).map((item) => <option key={item.id} value={item.id}>{item.name} · {money(item.price)}</option>)}
          </select>
        )}
        <label className="field">Note
          <textarea value={note} disabled={existing?.status === 'signed'} onChange={(event) => setNote(event.target.value)} />
        </label>
        <p className="money" style={{ fontSize: '1.8rem', fontWeight: 750 }}>{money(total)}</p>
        {payOverTimeAvailable(total, data.settings.payOverTimeMinimum) && <p className="badge" data-testid="pay-over-time">Pay over time available</p>}
        <p className="small muted">Sample quote. Not a contract.</p>
      </section>
      {existing?.status === 'signed' ? (
        <section className="card stack">
          <strong>Signed by {existing.signatureName}</strong>
          {existing.signedAt && <p className="muted">{formatWhen(existing.signedAt)}</p>}
          {existing.signatureDataUrl && <img src={existing.signatureDataUrl} alt="Signature" />}
          {!existing.jobId && (
            <button className="btn" type="button" disabled={save.pending} onClick={() => save.run(() => save.post<{ id: string }>(`/api/estimates/${existing.id}/convert`)).then((jobResult) => jobResult && navigate(`/jobs/${jobResult.id}`))}>
              Create job from estimate
            </button>
          )}
          {existing.jobId && <Link className="btn secondary" to={`/jobs/${existing.jobId}`}>Open the job</Link>}
          {(existing.jobId || job?.id) && (
            <Link className="btn" data-testid="send-estimate-with-photos" to={`/jobs/${existing.jobId || job?.id}/send?kind=estimate&estimate=${existing.id}`}>
              Send estimate with photos
            </Link>
          )}
        </section>
      ) : (
        <section className="card stack">
          <h2>Sign on the phone</h2>
          <SignaturePad onChange={setSignature} />
          <label className="field">Name
            <input value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="row">
            <input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} style={{ width: 22, height: 22 }} />
            <span>This is a sample signature for the demo. It is not a legal contract.</span>
          </label>
          {save.error && <p className="error">{save.error}</p>}
          <button className="btn secondary" type="button" disabled={save.pending || !customerId} onClick={() => saveDraft()}>Save draft</button>
          <button
            className="btn"
            type="button"
            disabled={save.pending || !agreed || !signature || !name || !customerId}
            onClick={async () => {
              const draft = await saveDraft()
              const estimateId = recordId(draft)
              if (!estimateId) return
              const signed = await save.run(() => save.post(`/api/estimates/${estimateId}/sign`, { signatureName: name, signatureDataUrl: signature }))
              if (signed) navigate(`/estimates/${estimateId}`)
            }}
          >
            Sign estimate
          </button>
        </section>
      )}
    </div>
  )
}

function PriceImport() {
  const save = useSave()
  const [csv, setCsv] = useState('category,item,unit,recommended_price\n')
  const [message, setMessage] = useState('')
  return (
    <form className="card stack" onSubmit={(event) => {
      event.preventDefault()
      void save.run(() => save.post<{ added: number; updated: number }>('/api/catalog/import', { csv })).then((result) => {
        if (result) setMessage(`Imported. Added ${result.added}, updated ${result.updated}. Jobs already booked were not changed.`)
      })
    }}>
      <h2>Import price book CSV</h2>
      <p className="muted">Columns: category, item, unit, recommended_price. Sample items stay until you import the real list.</p>
      <textarea value={csv} onChange={(event) => setCsv(event.target.value)} rows={5} />
      {message && <p>{message}</p>}
      {save.error && <p className="error">{save.error}</p>}
      <button className="btn secondary" type="submit">Import CSV</button>
    </form>
  )
}

export function PriceList({ editing }: { editing: boolean }) {
  usePage(editing ? 'Catalog' : 'Prices', !editing)
  const { data } = useData()
  const save = useSave()
  const [draft, setDraft] = useState({ name: '', category: 'Air', price: 149, checklist: 'Walk the job\nBefore and after photos' })
  const groups = useMemo(() => {
    const map = new Map<string, CatalogItem[]>()
    const ordered = [...data.catalog].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name))
    for (const item of ordered) {
      const list = map.get(item.category) ?? []
      list.push(item)
      map.set(item.category, list)
    }
    return [...map.entries()]
  }, [data.catalog])

  return (
    <div className="stack" style={{ marginTop: editing ? 12 : 0 }}>
        <p className="muted">Sample price book. Each item is labeled sample until a real list is imported. Editing the book does not change jobs already booked.</p>
        {editing && <PriceImport />}
      {groups.map(([category, items]) => (
        <section key={category} className="stack">
          <h2>{category}</h2>
          {items.map((item) => (
            <article key={item.id} className="card stack">
              <div className="between">
                <strong>{item.name}</strong>
                {editing ? (
                  <input
                    style={{ maxWidth: 110 }}
                    inputMode="decimal"
                    defaultValue={item.price}
                    onBlur={(event) => {
                      const price = Number(event.target.value)
                      if (price !== item.price) void save.run(() => save.patch(`/api/catalog/${item.id}`, { ...item, price }))
                    }}
                  />
                ) : <span className="money">{money(item.price)}</span>}
              </div>
              <p className="muted">{item.sample ? 'Sample · ' : ''}{item.active === false ? 'Inactive · ' : ''}{item.category} · {item.unit || 'job'} · sort {item.sortOrder ?? 0} · {item.description}</p>
              {editing && (
                <div className="row">
                  <label className="field">Unit
                    <input defaultValue={item.unit || 'job'} onBlur={(event) => {
                      const unit = event.target.value.trim()
                      if (unit && unit !== item.unit) void save.run(() => save.patch(`/api/catalog/${item.id}`, { ...item, unit }))
                    }} />
                  </label>
                  <label className="field">Sort
                    <input inputMode="numeric" defaultValue={item.sortOrder ?? 0} onBlur={(event) => {
                      const sortOrder = Number(event.target.value)
                      if (sortOrder !== item.sortOrder) void save.run(() => save.patch(`/api/catalog/${item.id}`, { ...item, sortOrder }))
                    }} />
                  </label>
                  <label className="row">
                    <input type="checkbox" defaultChecked={item.active !== false} onChange={(event) => {
                      void save.run(() => save.patch(`/api/catalog/${item.id}`, { ...item, active: event.target.checked }))
                    }} />
                    <span>Active</span>
                  </label>
                </div>
              )}
            </article>
          ))}
        </section>
      ))}
      {editing && (
        <form
          className="card stack"
          onSubmit={(event) => {
            event.preventDefault()
            void save.run(() => save.post('/api/catalog', {
              ...draft,
              checklist: draft.checklist.split('\n').map((line) => line.trim()).filter(Boolean),
            }))
          }}
        >
          <h2>Add a sample service</h2>
          <input placeholder="Name" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          <input placeholder="Category" value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} />
          <input inputMode="decimal" value={draft.price} onChange={(event) => setDraft({ ...draft, price: Number(event.target.value) })} />
          <textarea value={draft.checklist} onChange={(event) => setDraft({ ...draft, checklist: event.target.value })} />
          {save.error && <p className="error">{save.error}</p>}
          <button className="btn" type="submit" disabled={save.pending}>Add service</button>
        </form>
      )}
    </div>
  )
}

export function Welcome() {
  const { setSession } = useSession()
  const navigate = useNavigate()
  const [mode, setMode] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const techs = [
    { id: 'tech_marcus', name: 'Marcus Hale', color: '#2F6DB5' },
    { id: 'tech_alicia', name: 'Alicia Nguyen', color: '#247C7B' },
    { id: 'tech_devin', name: 'Devin Brooks', color: '#1B354B' },
  ]

  useEffect(() => {
    api<{ mode: string }>('/api/auth').then((body) => setMode(body.mode)).catch(() => setMode('demo'))
  }, [])

  async function signIn(event: FormEvent) {
    event.preventDefault()
    setPending(true)
    setError('')
    try {
      const result = await post<{ token: string; viewer: { role: string; techId: string; name: string } }>('/api/auth/login', { username, password })
      const role = result.viewer.role === 'owner' || result.viewer.role === 'office' ? result.viewer.role : 'technician'
      setSession({ role, techId: result.viewer.techId ?? '', name: result.viewer.name, token: result.token })
      navigate(takeTapTestReturn() ?? (role === 'technician' ? '/today' : '/office'))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in.')
      setPending(false)
    }
  }

  return (
    <div className="welcome">
      <div className="welcome-inner">
        <div className="between">
          <span className="tiny">Appearance</span>
          <ThemeSwitch />
        </div>
        <Logo />
        <div>
          <h1>Field demo</h1>
          <p className="muted">Atlanta customers here are fictional. Nothing is texted, emailed, charged, or sent to HighLevel.</p>
        </div>
        <ContactLine />
        {mode === 'unconfigured' ? (
          <>
            <h2>Sign-in not configured</h2>
            <p>This app is not open. Google sign-in has to be set before real jobs can be shown.</p>
          </>
        ) : mode === 'local' ? (
          <form className="stack" onSubmit={(event) => void signIn(event)}>
            <h2>Sign in</h2>
            <input autoComplete="username" placeholder="Username" value={username} onChange={(event) => setUsername(event.target.value)} />
            <input type="password" autoComplete="current-password" placeholder="Password" value={password} onChange={(event) => setPassword(event.target.value)} />
            {error && <p className="error">{error}</p>}
            <button className="btn" type="submit" disabled={pending}>Sign in</button>
          </form>
        ) : mode === 'demo' ? (
          <>
            <h2>Who’s looking?</h2>
            <button
              className="choice"
              type="button"
              data-testid="welcome-office"
              onClick={() => {
                setSession({ role: 'owner', techId: '', name: BRAND.owner })
                navigate(takeTapTestReturn() ?? '/office')
              }}
            >
              <span className="dot" style={{ background: 'var(--navy)' }} />
              <span><strong>{BRAND.owner}</strong><br /><span className="muted">Office · dispatch, team, and money</span></span>
            </button>
            {techs.map((tech) => (
              <button
                key={tech.id}
                className="choice"
                type="button"
                data-testid={`welcome-${tech.id}`}
                onClick={() => {
                  setSession({ role: 'technician', techId: tech.id, name: tech.name })
                  navigate(takeTapTestReturn() ?? '/today')
                }}
              >
                <span className="dot" style={{ background: tech.color }} />
                <span><strong>{tech.name}</strong><br /><span className="muted">Technician</span></span>
              </button>
            ))}
            <p className="small muted">You can switch from the header any time.</p>
            <a className="btn secondary" href="/google-sign-in">Google sign-in</a>
          </>
        ) : mode === 'google' ? (
          <>
            <h2>Sign in</h2>
            <a className="btn" href="/google-sign-in">Continue with Google</a>
            <p className="muted">Only a Google email on the allowed list can sign in.</p>
          </>
        ) : mode === 'accounts' ? (
          <p>Ask the office for your login.</p>
        ) : (
          <p className="muted">Loading…</p>
        )}
      </div>
    </div>
  )
}
