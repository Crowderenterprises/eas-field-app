import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BRAND, PAYMENT_POLICY } from '../shared/brand.ts'
import { addDays, directionLinks, formatAddress, formatDay, formatTime, formatWhen, money, weekdayShort } from '../shared/format.ts'
import { defaultRouteDate, routeStripDays } from '../shared/routeDays.ts'
import { needsGeocode } from '../shared/routeMap.ts'
import { payOverTimeAvailable } from '../shared/billing.ts'
import { payModeLabel } from '../shared/payRules.ts'
import { isDnd, jobMoney, lineAmount, techStatement } from '../shared/selectors.ts'
import { jobPayCode } from '../shared/jobNumber.ts'
import { SETTLED_OUTSIDE_APP, settledOutsideApp } from '../shared/settledHistory.ts'
import { payoutWeekdayLabel, settlementWeek } from '../shared/payout.ts'
import { cashHeldBy } from '../shared/cashPay.ts'
import { techShortName } from '../shared/names.ts'
import type { CatalogItem, EstimateLine } from '../shared/types.ts'
import { api, post } from './api.ts'
import { useData, useSave } from './data.tsx'
import { useSession } from './session.tsx'
import { takeTapTestReturn } from './tapTestReturn.ts'
import { ThemeSwitch } from './theme.tsx'
import { SignaturePad } from './signPad.tsx'
import { DecimalInput } from './numberField.tsx'
import { ActionError, ContactLine, Logo, PayChip, Sheet, SignOutCard, usePage } from './ui.tsx'
import { techHome } from '../shared/homePrivacy.ts'
import { RouteMap, scrollToStop } from './routeMap.tsx'
import { GrowTextarea } from './growText.tsx'
import { CUSTOM_PENDING_MESSAGE, CustomItemPicker } from './customItem.tsx'

function recordId(value: unknown): string {
  if (typeof value === 'object' && value !== null && 'id' in value) {
    const id = value.id
    return typeof id === 'string' ? id : ''
  }
  return ''
}

type RouteSuggestion = {
  jobIds: string[]
  timesConflict: boolean
  newDay: boolean
  note: string
  endsNearHome: boolean
}

export function RoutePage() {
  usePage('Route')
  const { data, reload } = useData()
  const { session } = useSession()
  const save = useSave()
  const technician = session?.role === 'technician'
  const canReorder = session?.role !== 'technician'
  const canOptimize = session?.role === 'owner' || session?.role === 'dispatcher'
  const canSeeHome = session?.role === 'owner' || session?.role === 'dispatcher' || session?.role === 'technician'
  const canOpenTeam = session?.role === 'owner' || session?.role === 'office'
  const dispatcher = session?.role === 'dispatcher'
  const [assigningStop, setAssigningStop] = useState<Record<string, boolean>>({})
  const [assignNotes, setAssignNotes] = useState<Record<string, string>>({})
  async function assignStop(jobId: string, techId: string) {
    setAssigningStop((current) => ({ ...current, [jobId]: true }))
    try {
      const updated = await save.run(() => save.patch(`/api/jobs/${jobId}`, { techId: techId || null }), jobId)
      if (updated) {
        const tech = data.techs.find((item) => item.id === techId)
        setAssignNotes((current) => ({ ...current, [jobId]: tech ? `Assigned to ${techShortName(tech.name)}.` : 'Moved to Unassigned.' }))
        await reload({ quiet: true })
      }
    } finally {
      setAssigningStop((current) => ({ ...current, [jobId]: false }))
    }
  }
  const [params, setParams] = useSearchParams()
  const [techId, setTechId] = useState(technician ? session.techId : 'all')
  const [selectedId, setSelectedId] = useState('')
  const [legs, setLegs] = useState<Record<string, string>>({})
  const [homeDrive, setHomeDrive] = useState('')
  const [suggestion, setSuggestion] = useState<RouteSuggestion | null>(null)
  const [directionsFor, setDirectionsFor] = useState('')
  const [unknownIds, setUnknownIds] = useState<string[]>([])
  const routeTech = technician ? session.techId : techId
  const selectedTech = data.techs.find((tech) => tech.id === routeTech)
  const home = canSeeHome && routeTech !== 'all' ? techHome(selectedTech) : null
  const homeMissing = Boolean(routeTech && routeTech !== 'all' && selectedTech && !home && selectedTech.homeSet !== true)
  const visibleJobs = data.jobs.filter((job) => job.status !== 'cancelled' && (routeTech === 'all' || job.techId === routeTech))
  const datesWithJobs = [...new Set(visibleJobs.map((job) => job.date))]
  const paramDate = params.get('date') ?? ''
  const date = /^\d{4}-\d{2}-\d{2}$/.test(paramDate) ? paramDate : defaultRouteDate(data.today, datesWithJobs)
  const strip = routeStripDays(data.today)
  const stops = visibleJobs
    .filter((job) => job.date === date)
    .sort((a, b) => (a.routeOrder ?? 99) - (b.routeOrder ?? 99) || a.start.localeCompare(b.start))
  const unknownStops = stops.filter((job) => {
    const customer = data.customers.find((item) => item.id === job.customerId)
    return unknownIds.includes(job.id) || !customer || needsGeocode(customer.lat, customer.lng)
  })
  const approximateStops = stops.filter((job) => {
    const customer = data.customers.find((item) => item.id === job.customerId)
    return Boolean(customer?.geocodeApproximate) && !needsGeocode(customer!.lat, customer!.lng)
  })

  function moveDay(next: string) {
    const copy = new URLSearchParams(params)
    copy.set('date', next)
    setParams(copy)
  }

  useEffect(() => {
    if (params.get('date')) return
    const next = defaultRouteDate(data.today, datesWithJobs)
    if (next === data.today) return
    const copy = new URLSearchParams(params)
    copy.set('date', next)
    setParams(copy, { replace: true })
  }, [data.today, datesWithJobs.join(','), params, setParams])

  useEffect(() => {
    setSuggestion(null)
    if (!canOptimize || !routeTech || routeTech === 'all' || stops.length === 0) return
    void api<RouteSuggestion>(`/api/dispatch/optimize?techId=${encodeURIComponent(routeTech)}&date=${encodeURIComponent(date)}`)
      .then((body) => setSuggestion(body))
      .catch(() => setSuggestion(null))
  }, [canOptimize, routeTech, date, stops.length])

  async function reorder(jobId: string, direction: -1 | 1) {
    if (!routeTech || routeTech === 'all') return
    const ids = stops.map((job) => job.id)
    const index = ids.indexOf(jobId)
    const next = index + direction
    if (index < 0 || next < 0 || next >= ids.length) return
    const copy = ids.slice()
    const swap = copy[index]
    copy[index] = copy[next]
    copy[next] = swap
    await save.run(() => post('/api/dispatch/reorder', { techId: routeTech, date, jobIds: copy }), jobId)
  }

  async function acceptSuggestion() {
    if (!routeTech || routeTech === 'all' || !suggestion) return
    const result = await save.run(() => post('/api/dispatch/optimize/accept', { techId: routeTech, date }), 'optimize')
    if (!result) return
    await reload()
  }

  const suggestedStops = suggestion?.jobIds.map((id) => stops.find((job) => job.id === id)).filter((job): job is typeof stops[number] => Boolean(job)) ?? []
  const directionJob = stops.find((job) => job.id === directionsFor)
  const directionCustomer = data.customers.find((item) => item.id === directionJob?.customerId)
  const directionLinksFor = directionCustomer ? directionLinks(formatAddress(directionCustomer), directionCustomer.geocodeApproximate ? undefined : directionCustomer) : null

  return (
    <div className="pad stack">
      {!technician && (
        <div className="chips" data-testid="route-tech-switch">
          <button type="button" className={techId === 'all' ? 'chip selected' : 'chip'} onClick={() => setTechId('all')}>All</button>
          {data.techs.map((tech) => (
            <button key={tech.id} type="button" className={techId === tech.id ? 'chip selected' : 'chip'} onClick={() => setTechId(tech.id)}>{techShortName(tech.name)}</button>
          ))}
        </div>
      )}
      <div className="between" data-testid="route-day-nav">
        <button className="btn secondary inline" type="button" data-testid="route-prev-day" onClick={() => moveDay(addDays(date, -1))}>Previous</button>
        <strong>{formatDay(date)}</strong>
        <button className="btn secondary inline" type="button" data-testid="route-next-day" onClick={() => moveDay(addDays(date, 1))}>Next</button>
      </div>
      <div className="route-days" data-testid="route-day-strip">
        {strip.map((day) => {
          const count = visibleJobs.filter((job) => job.date === day).length
          return (
            <button key={day} type="button" className={day === date ? 'chip selected' : 'chip'} data-testid={`route-day-${day}`} onClick={() => moveDay(day)}>
              {weekdayShort(day)} {formatDay(day, false)} · {count}
            </button>
          )
        })}
      </div>
      {date !== data.today && !visibleJobs.some((job) => job.date === data.today) && (
        <p className="muted" data-testid="route-jumped">Nothing today. Showing the next day with jobs.</p>
      )}
      {home && (
        dispatcher
          ? <p className="muted" data-testid="route-home">{techShortName(selectedTech?.name)}'s start</p>
          : <p className="muted" data-testid="route-home">Home · {home.address}</p>
      )}
      {homeMissing && (
        <p className="card" data-testid="route-no-home">
          No home start is set for {techShortName(selectedTech?.name, 'this technician')}.{' '}
          {canOpenTeam ? <Link to="/office/team">Set it on the Team page.</Link> : 'The office sets it on the Team page.'}
        </p>
      )}
      {unknownStops.length > 0 && (
        <section className="card stack" data-testid="route-unknown">
          <strong>Unknown location</strong>
          {unknownStops.map((job) => {
            const customer = data.customers.find((item) => item.id === job.customerId)
            return <p key={job.id}>{customer?.name ?? 'Job'} · {customer ? formatAddress(customer) : 'No address'}</p>
          })}
        </section>
      )}
      {approximateStops.length > 0 && (
        <section className="card stack" data-testid="route-approximate">
          <strong>Approximate location</strong>
          {approximateStops.map((job) => {
            const customer = data.customers.find((item) => item.id === job.customerId)
            return <p key={job.id}>{customer?.name ?? 'Job'} · {customer ? formatAddress(customer) : 'No address'}</p>
          })}
        </section>
      )}
      {canOptimize && routeTech !== 'all' && stops.length > 0 && (
        <section className="card stack" data-testid="optimize-route">
          <div className="between">
            <strong>Optimize route</strong>
            <button className="btn secondary inline" type="button" data-testid="optimize-refresh" onClick={() => {
              void api<RouteSuggestion>(`/api/dispatch/optimize?techId=${encodeURIComponent(routeTech)}&date=${encodeURIComponent(date)}`).then(setSuggestion)
            }}>Optimize route</button>
          </div>
          {suggestion && (
            <>
              <p className="muted" data-testid="optimize-note">{suggestion.newDay ? 'New day suggestion. ' : ''}{suggestion.note}</p>
              <ol data-testid="optimize-order">
                {suggestedStops.map((job) => {
                  const customer = data.customers.find((item) => item.id === job.customerId)
                  return <li key={job.id}>{customer?.name ?? job.id} · {formatTime(job.start)}</li>
                })}
              </ol>
              {suggestion.endsNearHome && <p className="small muted">Last stop is the closest to home.</p>}
              <button className="btn" type="button" data-testid="optimize-accept" disabled={save.pending || suggestion.timesConflict} onClick={() => void acceptSuggestion()}>
                Accept suggestion
              </button>
              <ActionError message={save.errorFor('optimize')} />
            </>
          )}
        </section>
      )}
      {stops.length === 0 ? (
        <div className="card"><h2>No stops on this day.</h2><p className="muted">When jobs are on the board, they show up here in appointment order.</p></div>
      ) : (
        <>
          <RouteMap
            jobs={stops}
            customers={data.customers}
            selectedId={selectedId}
            home={home}
            onSelect={(jobId) => {
              setSelectedId(jobId)
              scrollToStop(jobId, 'stop')
            }}
            onLegs={setLegs}
            onHomeDrive={setHomeDrive}
            onUnknown={setUnknownIds}
          />
          {stops.map((job, index) => {
            const customer = data.customers.find((item) => item.id === job.customerId)
            if (!customer) return null
            const links = directionLinks(formatAddress(customer), customer.geocodeApproximate ? undefined : customer)
            return (
              <article key={job.id} className={selectedId === job.id ? 'card stack route-hit' : 'card stack'} id={`stop-${job.id}`} data-testid={`stop-${job.id}`}>
                <div className="between">
                  <strong>{index + 1}. {customer.name}</strong>
                  <span>{formatTime(job.start)}</span>
                </div>
                {dispatcher && (
                  <label className="field" data-testid={`route-assign-${job.id}`}>
                    Technician
                    <select
                      value={job.techId ?? ''}
                      disabled={Boolean(assigningStop[job.id]) || save.pending}
                      data-testid={`route-assign-select-${job.id}`}
                      onChange={(event) => void assignStop(job.id, event.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {data.techs.filter((tech) => tech.active || tech.id === job.techId).map((tech) => (
                        <option key={tech.id} value={tech.id}>{tech.name}</option>
                      ))}
                    </select>
                  </label>
                )}
                {dispatcher && assigningStop[job.id] && <p className="small muted">Saving…</p>}
                {dispatcher && assignNotes[job.id] && !assigningStop[job.id] && <p className="small" data-testid={`route-assign-note-${job.id}`}>{assignNotes[job.id]}</p>}
                <p className="muted">{customer.neighborhood}</p>
                {(unknownIds.includes(job.id) || needsGeocode(customer.lat, customer.lng)) && (
                  <p className="small" data-testid={`unknown-${job.id}`}>Unknown location</p>
                )}
                {customer.geocodeApproximate && !needsGeocode(customer.lat, customer.lng) && (
                  <p className="small" data-testid={`approx-${job.id}`}>Approximate location</p>
                )}
                {legs[job.id] && <p className="small" data-testid={`leg-${job.id}`}>{legs[job.id]}</p>}
                <button className="btn secondary" type="button" data-testid={`directions-open-${job.id}`} onClick={() => setDirectionsFor(job.id)}>Directions</button>
                <div className="dir-grid">
                  <a href={links.google} target="_blank" rel="noreferrer">Google</a>
                  <a href={links.apple} target="_blank" rel="noreferrer">Apple</a>
                  <a href={links.waze} target="_blank" rel="noreferrer">Waze</a>
                </div>
                {canReorder && routeTech !== 'all' && (
                  <div className="btn-row">
                    <button className="btn secondary" type="button" data-testid={`route-up-${job.id}`} disabled={save.pending || index === 0} onClick={() => void reorder(job.id, -1)}>Move up</button>
                    <button className="btn secondary" type="button" data-testid={`route-down-${job.id}`} disabled={save.pending || index === stops.length - 1} onClick={() => void reorder(job.id, 1)}>Move down</button>
                  </div>
                )}
                <ActionError message={save.errorFor(job.id)} />
              </article>
            )
          })}
          {homeDrive && <p className="card" data-testid="drive-home">{homeDrive}</p>}
        </>
      )}
      {directionLinksFor && directionCustomer && (
        <Sheet title={`Directions · ${directionCustomer.name}`} onClose={() => setDirectionsFor('')}>
          <div className="dir-grid" data-testid="directions-sheet">
            <a href={directionLinksFor.google} target="_blank" rel="noreferrer">Google</a>
            <a href={directionLinksFor.apple} target="_blank" rel="noreferrer">Apple</a>
            <a href={directionLinksFor.waze} target="_blank" rel="noreferrer">Waze</a>
          </div>
        </Sheet>
      )}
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
            <div className="between"><strong>{tech.name}</strong><span className="money">{money(statement?.net ?? 0)}</span></div>
            <p className="muted">{payModeLabel(tech.payMode)} · {tech.payMode === 'flat' ? 'flat pay' : `${Math.round(tech.commissionRate * 100)}%`}</p>
          </Link>
        )
      })}
    </div>
  )
}

export function Statement({ techId, allowPayout = false }: { techId: string; allowPayout?: boolean }) {
  const { data } = useData()
  const { session } = useSession()
  const save = useSave()
  const [amount, setAmount] = useState(50)
  const techView = session?.role === 'technician'
  const prepared = techView ? data.techPay?.find((entry) => entry.techId === techId) : null
  const live = techStatement(data, techId)
  const statement = prepared
    ? {
      tech: data.techs.find((tech) => tech.id === techId),
      lines: prepared.lines,
      earned: prepared.earned,
      tips: prepared.tips,
      tipPay: prepared.tipPay,
      paidOut: prepared.paidOut,
      balance: prepared.balance,
      cashHeld: prepared.cashHeld ?? 0,
      cashTips: prepared.cashTips ?? 0,
      cardTips: prepared.cardTips ?? 0,
      handedIn: prepared.handedIn ?? 0,
      net: prepared.net ?? prepared.earned,
    }
    : live
  if (!statement?.tech) return <div className="pad">Technician not found.</div>
  const week = settlementWeek(data.today, data.settings.payoutWeekday)
  const weekStatement = techView ? null : techStatement(data, techId, week)
  const payoutDate = prepared?.payoutDate ?? week.payoutDate
  const payoutLabel = payoutWeekdayLabel(prepared?.payoutWeekday ?? data.settings.payoutWeekday)
  const weekStart = prepared?.weekStart ?? week.start
  const weekEnd = prepared?.weekEnd ?? week.end
  const net = prepared?.weekNet ?? weekStatement?.net ?? statement.net ?? 0
  const earned = prepared?.weekEarned ?? weekStatement?.earned ?? statement.earned
  const cardTips = prepared?.weekCardTips ?? weekStatement?.cardTips ?? statement.cardTips ?? 0
  const cashTips = prepared?.weekCashTips ?? weekStatement?.cashTips ?? statement.cashTips ?? 0
  const cashHeld = prepared?.weekCashHeld ?? weekStatement?.cashHeld ?? statement.cashHeld ?? 0
  const handedIn = prepared?.weekHandedIn ?? weekStatement?.handedIn ?? statement.handedIn ?? 0
  return (
    <div className="stack" style={{ marginTop: 12 }}>
      <section className="card stack" data-testid="tech-settlement">
        <p className="tiny">{statement.tech.name}</p>
        <p className="muted" data-testid="tech-payout-date">Pay week Monday {formatDay(weekStart, false)} – Sunday {formatDay(weekEnd, false)}. Paid out {payoutLabel}, {formatDay(payoutDate, false)}.</p>
        <p className="muted">Net · commission plus card, tap, and Zelle tips, minus cash held</p>
        <p className="money" data-testid="settlement-net" style={{ fontSize: '2.2rem', fontWeight: 750 }}>{money(net)}</p>
        <p className="small muted">{net >= 0 ? 'Positive means the business owes this technician.' : 'Negative means this technician owes the business.'}</p>
        <div className="between"><span>Commission</span><span className="money" data-testid="settlement-commission">{money(earned)}</span></div>
        <div className="between"><span>Tips on card, tap, and Zelle</span><span className="money" data-testid="settlement-card-tips">{money(cardTips)}</span></div>
        <div className="between"><span>Cash tips</span><span className="money" data-testid="settlement-cash-tips">{money(cashTips)}</span></div>
        <div className="between"><span>Cash held by tech</span><span className="money" data-testid="settlement-cash-held">{money(cashHeld)}</span></div>
        <div className="between"><span>Cash handed in</span><span className="money">{money(handedIn)}</span></div>
        <p className="small muted">Cash tips stay with the technician. They are shown here and are not added or subtracted. Tips go 100% to this technician.</p>
        <details data-testid="how-calculated">
          <summary>How this is calculated</summary>
          <p className="small">Commission base is the job subtotal of services after discounts. Tips, card surcharge, sales tax, and refunds stay out of that base, and a refunded service amount reduces it. The office sets each technician’s rate. The current default is 30%. Commission is rounded to the cent once per job.{techView ? '' : ' Mister Brush jobs keep the existing split: the partner share comes off first, and that commission math is unchanged.'}</p>
          <p className="small">Net = commission + tips on card, tap, and Zelle − cash held. Cash held is cash collected for jobs, minus cash handed in. A cash tip stays with the technician.</p>
        </details>
        <div className="between"><span>Sample payouts</span><span className="money">{money(statement.paidOut)}</span></div>
        <p className="small muted">{payModeLabel(statement.tech.payMode)}. A later pay-rule change does not rewrite a completed job.{techView ? '' : ' Mister Brush jobs pay commission on Express Air’s half only.'}</p>
      </section>
      {(techView ? statement.lines : (weekStatement?.lines ?? [])).map((line) => {
        const customer = data.customers.find((item) => item.id === line.customerId)
        const hideMath = techView && Boolean(line.hideBreakdown)
        return (
          <article key={line.paymentId} className="card" data-testid={`job-line-${line.jobId}`}>
            <div className="between"><strong>{line.jobCode} · {customer?.name}</strong><span className="money">{money(line.commission)}</span></div>
            {hideMath ? (
              <p className="muted">{formatDay(line.date, false)}{line.tip > 0 ? ` · tip ${money(line.tip)}` : ''}</p>
            ) : (
              <>
                <p className="muted">{formatDay(line.date, false)} · services {money(line.amount)} · {Math.round(line.rate * 100)}% · tip {money(line.tip)}{!techView && line.partner ? ` · partner ${money(line.partner)}` : ''}</p>
                <p className="small muted">{line.calculation}</p>
              </>
            )}
          </article>
        )
      })}
      {(techView ? statement.lines : (weekStatement?.lines ?? [])).length === 0 && <p className="muted">No paid jobs for this tech this week.</p>}
      {data.jobs.filter((job) => job.techId === techId && settledOutsideApp(job, data) && job.date >= weekStart && job.date <= weekEnd).map((job) => (
        <p key={job.id} className="small" data-testid={`settled-${job.id}`}>{jobPayCode(job)} {SETTLED_OUTSIDE_APP}. Not counted in this payout.</p>
      ))}
      <button
        className="btn secondary"
        type="button"
        data-testid="tech-payout-csv"
        onClick={() => {
          void fetch(`/api/payouts.csv?start=${encodeURIComponent(weekStart)}&techId=${encodeURIComponent(techId)}`, {
            headers: {
              ...(session?.role ? { 'x-demo-role': session.role } : {}),
              ...(session?.techId ? { 'x-demo-tech': session.techId } : {}),
              ...(session?.token ? { authorization: `Bearer ${session.token}` } : {}),
            },
          }).then(async (res) => {
            if (!res.ok) return
            const blob = await res.blob()
            const url = URL.createObjectURL(blob)
            const link = document.createElement('a')
            link.href = url
            link.download = 'payout.csv'
            link.click()
            URL.revokeObjectURL(url)
          })
        }}
      >
        Download CSV
      </button>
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
          <DecimalInput value={amount} onCommit={setAmount} />
          <ActionError message={save.error} />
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
        <p className="muted">{session?.role === 'technician' ? 'Technician' : session?.role === 'dispatcher' ? 'Dispatcher' : session?.role === 'office' ? 'Office' : 'Owner'}</p>
        <p>{data.settings.collectOnSite ? 'On-site payment is on.' : 'Invoice link is the first payment step.'}</p>
        <p className="small">{PAYMENT_POLICY}</p>
      </section>
      <section className="card stack">
        <strong>Appearance</strong>
        <ThemeSwitch />
      </section>
      <Link className="card" to="/report-problem" data-testid="report-problem">Report a problem</Link>
      <Link className="card" to="/money">My money</Link>
      <Link className="card" to="/prices">Price list</Link>
      {session?.role !== 'technician' && <Link className="card" to="/office">Open the office board</Link>}
      <SignOutCard />
      <ContactLine />
    </div>
  )
}

export function CustomerPage() {
  usePage('Customer', true)
  const { id = '' } = useParams()
  const { data } = useData()
  const { session } = useSession()
  const customer = data.customers.find((item) => item.id === id)
  if (!customer) return <div className="pad">Customer not found.</div>
  const jobs = data.jobs.filter((job) => job.customerId === id).sort((a, b) => b.date.localeCompare(a.date))
  const estimates = data.estimates.filter((estimate) => estimate.customerId === id)
  return (
    <div className="pad stack">
      <h2>{customer.name}</h2>
      <p className="muted keep-lines">{customer.notes}</p>
      <p>{customer.phone}</p>
      <p>{formatAddress(customer)}</p>
      <Link className="btn" to={`/estimates/new?customer=${customer.id}`}>New estimate</Link>
      <h2>Jobs</h2>
      {jobs.length === 0 && <p className="muted">No jobs yet.</p>}
      {jobs.map((job) => {
        const summary = jobMoney(data, job)
        return (
          <Link key={job.id} to={`/jobs/${job.id}`} className="card">
            <div className="between"><span>{formatDay(job.date, false)}</span><PayChip state={summary.state} label={session?.role === 'dispatcher' ? job.payLabel : cashHeldBy(data, job)} /></div>
            <p>{job.lines.map((line) => line.name).join(', ')}</p>
            {isDnd(job) && session?.role !== 'technician' && <p className="small">Mister Brush - do not text</p>}
          </Link>
        )
      })}
      <h2>Estimates</h2>
      {estimates.map((estimate) => (
        <Link key={estimate.id} to={`/estimates/${estimate.id}`} className="card">
          <strong>{estimate.status === 'signed' ? 'Signed' : 'Draft'}</strong>
          <p className="money">{money(estimate.lines.reduce((sum, line) => sum + lineAmount(line), 0))}</p>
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
  const [lines, setLines] = useState<(Omit<EstimateLine, 'id'> & { id?: string })[]>(existing?.lines ?? job?.lines.map((line) => ({ name: line.name, price: line.price, quantity: line.quantity || 1, description: line.description ?? '' })) ?? [])
  const [customPending, setCustomPending] = useState(false)
  const [customError, setCustomError] = useState('')
  const [customSaved, setCustomSaved] = useState('')
  const [note, setNote] = useState(existing?.note ?? '')
  const [name, setName] = useState(existing?.signatureName || customer?.name || '')
  const [agreed, setAgreed] = useState(false)
  const [signature, setSignature] = useState(existing?.signatureDataUrl ?? '')
  const total = lines.reduce((sum, line) => sum + lineAmount({ price: Number(line.price || 0), quantity: (line as { quantity?: number }).quantity ?? (job?.lines.find((jobLine) => jobLine.name === line.name)?.quantity), }), 0)

  async function saveDraft(nextLines = lines) {
    setCustomError('')
    if (customPending && nextLines === lines) {
      setCustomError(CUSTOM_PENDING_MESSAGE)
      return null
    }
    const payload = { customerId, techId: session?.techId || existing?.techId || null, lines: nextLines, note }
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
            <span>
              {line.name}{(line.quantity ?? 1) !== 1 ? ' × ' + line.quantity : ''}
              {line.description && <span className="small muted keep-lines" style={{ display: 'block' }}>{line.description}</span>}
            </span>
            <DecimalInput value={line.price} disabled={existing?.status === 'signed'} onCommit={(price) => setLines(lines.map((item, i) => i === index ? { ...item, price } : item))} />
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
        {existing?.status !== 'signed' ? (
          <CustomItemPicker
            onPendingChange={setCustomPending}
            limit={12}
            count={lines.length}
            onAdd={(item) => {
              const next = [...lines, item]
              setLines(next)
              setCustomError('')
              setCustomSaved('')
              if (customerId) {
                void saveDraft(next).then((saved) => {
                  if (saved) setCustomSaved('Custom item saved to the estimate.')
                  else setCustomError('The custom item was not saved. Tap Save draft to try again.')
                })
              }
            }}
            saveHint={customerId ? undefined : 'Custom item added. Choose a customer and tap Save draft to save it.'}
          />
        ) : existing.jobId ? (
          <Link className="btn add-custom-item" to={'/jobs/' + existing.jobId + '/items?custom=1'} data-testid="add-custom-item">+ Custom item</Link>
        ) : null}
        <label className="field">Note
          <GrowTextarea value={note} disabled={existing?.status === 'signed'} onChange={(event) => setNote(event.target.value)} />
        </label>
        {customError && <p className="error" role="alert">{customError}</p>}
        {customSaved && <p className="small" role="status">{customSaved}</p>}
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
            <span>{data.sampleData ? 'This is a sample signature for the demo. It is not a legal contract.' : 'I approve this estimate and authorize Express Air Solutions to perform the work listed above.'}</span>
          </label>
          <ActionError message={save.error} />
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

function CatalogEditCard({ item }: { item: CatalogItem }) {
  const save = useSave()
  const [price, setPrice] = useState(item.price)
  const [description, setDescription] = useState(item.description)
  const [unit, setUnit] = useState(item.unit || 'job')
  const [sortText, setSortText] = useState(String(item.sortOrder ?? 0))
  const [active, setActive] = useState(item.active !== false)
  const [saved, setSaved] = useState(false)
  const sortOrder = Number(sortText.trim() || 0)
  const dirty =
    price !== item.price ||
    description !== item.description ||
    unit.trim() !== (item.unit || 'job') ||
    (Number.isFinite(sortOrder) && sortOrder !== (item.sortOrder ?? 0)) ||
    active !== (item.active !== false)

  useEffect(() => {
    if (!dirty) {
      setPrice(item.price)
      setDescription(item.description)
      setUnit(item.unit || 'job')
      setSortText(String(item.sortOrder ?? 0))
      setActive(item.active !== false)
    }
  }, [item, dirty])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!dirty || save.pending) return
    setSaved(false)
    const ok = await save.run(() => save.patch(`/api/catalog/${item.id}`, {
      ...item,
      price,
      description,
      unit: unit.trim() || 'job',
      sortOrder: Number.isFinite(sortOrder) ? sortOrder : (item.sortOrder ?? 0),
      active,
    }))
    if (ok) setSaved(true)
  }

  return (
    <form className="card stack" onSubmit={(event) => void submit(event)}>
      <div className="between">
        <strong>{item.name}</strong>
        <div style={{ maxWidth: 110 }}>
          <DecimalInput value={price} onCommit={(next) => { setPrice(next); setSaved(false) }} />
        </div>
      </div>
      <p className="muted keep-lines">{item.sample ? 'Sample · ' : ''}{item.active === false ? 'Inactive · ' : ''}{item.category} · {item.unit || 'job'} · sort {item.sortOrder ?? 0} · {item.description}</p>
      <label className="field">Description
        <GrowTextarea
          data-testid={`catalog-description-${item.id}`}
          value={description}
          onChange={(event) => { setDescription(event.target.value); setSaved(false) }}
        />
      </label>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <label className="field">Unit
          <input value={unit} onChange={(event) => { setUnit(event.target.value); setSaved(false) }} />
        </label>
        <label className="field">Sort
          <input inputMode="numeric" value={sortText} onChange={(event) => { setSortText(event.target.value); setSaved(false) }} />
        </label>
        <label className="row">
          <input type="checkbox" checked={active} onChange={(event) => { setActive(event.target.checked); setSaved(false) }} />
          <span>Active</span>
        </label>
      </div>
      <ActionError message={save.error} />
      <div className="between">
        <button className="btn inline" type="submit" disabled={!dirty || save.pending} data-testid={`save-catalog-${item.id}`}>
          {save.pending ? 'Saving…' : 'Save'}
        </button>
        {saved && !dirty && <span className="chip">Saved</span>}
        {dirty && <span className="small muted">Unsaved changes</span>}
      </div>
    </form>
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
      <GrowTextarea value={csv} onChange={(event) => setCsv(event.target.value)} />
      {message && <p>{message}</p>}
      <ActionError message={save.error} />
      <button className="btn secondary" type="submit">Import CSV</button>
    </form>
  )
}

export function PriceList({ editing }: { editing: boolean }) {
  usePage(editing ? 'Catalog' : 'Prices', !editing)
  const { data } = useData()
  const save = useSave()
  const [draft, setDraft] = useState({ name: '', category: 'Air', description: '', price: 149 })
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
          {items.map((item) => editing ? (
            <CatalogEditCard key={item.id} item={item} />
          ) : (
            <article key={item.id} className="card stack">
              <div className="between">
                <strong>{item.name}</strong>
                <span className="money">{money(item.price)}</span>
              </div>
              <p className="muted keep-lines">{item.sample ? 'Sample · ' : ''}{item.active === false ? 'Inactive · ' : ''}{item.category} · {item.unit || 'job'} · sort {item.sortOrder ?? 0} · {item.description}</p>
            </article>
          ))}
        </section>
      ))}
      {editing && (
        <form
          className="card stack"
          onSubmit={(event) => {
            event.preventDefault()
            void save.run(() => save.post('/api/catalog', { ...draft, checklist: [] }))
          }}
        >
          <h2>Add a sample service</h2>
          <input placeholder="Name" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          <input placeholder="Category" value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} />
          <GrowTextarea placeholder="Description" data-testid="catalog-new-description" value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
          <DecimalInput value={draft.price} onCommit={(price) => setDraft({ ...draft, price })} />
          <ActionError message={save.error} />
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

  if (mode === 'google') return <Navigate to="/google-sign-in" replace />

  async function signIn(event: FormEvent) {
    event.preventDefault()
    setPending(true)
    setError('')
    try {
      const result = await post<{ token: string; viewer: { role: string; techId: string; name: string } }>('/api/auth/login', { username, password })
      const role = result.viewer.role === 'owner' || result.viewer.role === 'office' || result.viewer.role === 'dispatcher' ? result.viewer.role : 'technician'
      setSession({ role, techId: result.viewer.techId ?? '', name: result.viewer.name, token: result.token })
      navigate(takeTapTestReturn() ?? (role === 'technician' ? '/week' : role === 'dispatcher' ? '/office/dispatch' : '/office'))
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
            <button
              className="choice"
              type="button"
              data-testid="welcome-dispatcher"
              onClick={() => {
                setSession({ role: 'dispatcher', techId: '', name: 'Naomi' })
                navigate(takeTapTestReturn() ?? '/office/dispatch')
              }}
            >
              <span className="dot" style={{ background: '#8A5A2B' }} />
              <span><strong>Naomi (Dispatcher)</strong><br /><span className="muted">Board, routes, and customers</span></span>
            </button>
            {techs.map((tech) => (
              <button
                key={tech.id}
                className="choice"
                type="button"
                data-testid={`welcome-${tech.id}`}
                onClick={() => {
                  setSession({ role: 'technician', techId: tech.id, name: tech.name })
                  navigate(takeTapTestReturn() ?? '/week')
                }}
              >
                <span className="dot" style={{ background: tech.color }} />
                <span><strong>{tech.name}</strong><br /><span className="muted">Technician</span></span>
              </button>
            ))}
            <p className="small muted">You can switch from the header any time.</p>
          </>
        ) : mode === 'google' ? (
          <>
            <h2>Sign in</h2>
            <a className="btn" href="/google-sign-in">Continue with Google</a>
            <p className="muted">Only a Google account the office has set up can sign in.</p>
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
