import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { ReceiptSurchargeLines } from './surchargeNotice.tsx'
import { BRAND } from '../shared/brand.ts'
import { PAY_LABEL, STATUS_LABEL } from '../shared/format.ts'
import { payoutWeekdayLabel } from '../shared/payout.ts'
import { liveRibbonText } from '../shared/liveRibbon.ts'
import { techShortName } from '../shared/names.ts'
import { hasOfficeTechSwitch, signInRequiredMessage } from '../shared/signIn.ts'
import type { JobPayState, JobStatus } from '../shared/types.ts'
import { useData } from './data.tsx'
import { useSession, type Session } from './session.tsx'
import { signOut } from './signOut.ts'
import { ThemeSwitch } from './theme.tsx'

const PageCtx = createContext<{
  title: string
  back: boolean
  setTitle: (title: string) => void
  setBack: (back: boolean) => void
} | null>(null)

export function usePage(title: string, back = false) {
  const ctx = useContext(PageCtx)
  useEffect(() => {
    ctx?.setTitle(title)
    ctx?.setBack(back)
    document.title = `${title} · Express Air`
  }, [ctx, title, back])
}

export function PageState({ children }: { children: ReactNode }) {
  const [title, setTitle] = useState('Express Air')
  const [back, setBack] = useState(false)
  const value = useMemo(() => ({ title, back, setTitle, setBack }), [title, back])
  return <PageCtx.Provider value={value}>{children}</PageCtx.Provider>
}

export function Logo({ small = false }: { small?: boolean }) {
  return (
    <span className="logo-plate">
      <img className={small ? 'logo-sm' : 'logo'} src="/logo.png" alt="Express Air Solutions" />
    </span>
  )
}

export function ContactLine() {
  return (
    <p className="contact-line">
      {BRAND.legalName}
      <br />
      {BRAND.phone}
      <br />
      {BRAND.email}
    </p>
  )
}

export function StatusChip({ status }: { status: JobStatus }) {
  return <span className={`chip st-${status}`}>{STATUS_LABEL[status]}</span>
}

export function PayChip({ state, label }: { state: JobPayState; label?: string | null }) {
  return <span className={`chip pay-${state}`}>{label || PAY_LABEL[state]}</span>
}

export function Icon({ name }: { name: 'jobs' | 'route' | 'more' | 'home' | 'board' | 'money' | 'team' | 'search' }) {
  const paths: Record<typeof name, ReactNode> = {
    jobs: <><rect x="6" y="4" width="12" height="16" rx="2" /><path d="M9 4.5h6v2H9zM8 10h8M8 14h6" /></>,
    route: <><path d="M12 21s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10z" /><circle cx="12" cy="11" r="2" /></>,
    more: <path d="M5 7h14M5 12h14M5 17h14" />,
    home: <path d="M4 11.5 12 5l8 6.5V20H4zM10 20v-6h4v6" />,
    board: <><rect x="3" y="4" width="5" height="16" rx="1" /><rect x="10" y="4" width="5" height="10" rx="1" /><rect x="17" y="4" width="4" height="13" rx="1" /></>,
    money: <><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M3 10h18M7 15h4" /></>,
    team: <><circle cx="9" cy="9" r="3" /><circle cx="16" cy="10" r="2.2" /><path d="M4 19c1-3 2.8-4.5 5-4.5S13 16 14 19M14 19c.4-2 1.5-3.2 3.2-3.2 1.6 0 2.8 1 3.3 3.2" /></>,
    search: <><circle cx="11" cy="11" r="6" /><path d="M16 16l4 4" /></>,
  }
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      {paths[name]}
    </svg>
  )
}

function Tab({ to, label, icon }: { to: string; label: string; icon: 'jobs' | 'route' | 'more' | 'home' | 'board' | 'money' | 'team' | 'search' }) {
  return (
    <NavLink to={to} className={({ isActive }) => (isActive ? 'active' : '')}>
      <Icon name={icon} />
      {label}
    </NavLink>
  )
}

function Ribbon() {
  const { data } = useData()
  return <div className="ribbon">{liveRibbonText({ sampleData: data.sampleData, customerTexts: data.customerTexts, liveCharges: data.liveCharges })}</div>
}

function RefreshButton() {
  const { reload } = useData()
  const [busy, setBusy] = useState(false)
  return (
    <button
      className="btn secondary inline refresh-btn"
      type="button"
      data-testid="refresh-data"
      disabled={busy}
      onClick={() => {
        setBusy(true)
        void reload({ quiet: true }).finally(() => setBusy(false))
      }}
    >
      {busy ? 'Refreshing…' : 'Refresh'}
    </button>
  )
}

function PullToRefresh() {
  const { reload } = useData()
  const [label, setLabel] = useState('')
  const startY = useRef(0)
  const armed = useRef(false)
  const distance = useRef(0)
  const busy = useRef(false)

  useEffect(() => {
    const atTop = () => (window.scrollY || document.documentElement.scrollTop || 0) <= 0
    const blocked = () => Boolean(document.querySelector('.sheet-back'))
    const onStart = (event: TouchEvent) => {
      if (busy.current || blocked() || !atTop()) {
        armed.current = false
        return
      }
      startY.current = event.touches[0]?.clientY ?? 0
      armed.current = true
      distance.current = 0
    }
    const onMove = (event: TouchEvent) => {
      if (!armed.current || busy.current) return
      const y = event.touches[0]?.clientY ?? 0
      const dy = y - startY.current
      if (dy <= 0 || !atTop()) {
        distance.current = 0
        setLabel('')
        return
      }
      distance.current = dy
      if (dy > 8) event.preventDefault()
      setLabel(dy >= 64 ? 'Release to refresh' : 'Pull to refresh')
    }
    const onEnd = () => {
      if (!armed.current) return
      armed.current = false
      const shouldRefresh = distance.current >= 64
      distance.current = 0
      if (!shouldRefresh) {
        setLabel('')
        return
      }
      busy.current = true
      setLabel('Refreshing…')
      void reload({ quiet: true }).finally(() => {
        busy.current = false
        setLabel('')
      })
    }
    window.addEventListener('touchstart', onStart, { passive: true })
    window.addEventListener('touchmove', onMove, { passive: false })
    window.addEventListener('touchend', onEnd)
    window.addEventListener('touchcancel', onEnd)
    return () => {
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
      window.removeEventListener('touchcancel', onEnd)
    }
  }, [reload])

  if (!label) return null
  return <div className="pull-refresh" data-testid="pull-refresh" role="status">{label}</div>
}

export function TechChrome({ children }: { children: ReactNode }) {
  const page = useContext(PageCtx)
  const { session } = useSession()
  return (
    <div className="stage">
      <div className={page?.back ? 'phone has-thumb' : 'phone'}>
        <header className="topbar">
          {page?.back ? <BackButton /> : <Logo small />}
          <h1>{page?.title ?? 'Express Air'}</h1>
          <RefreshButton />
          <ThemeSwitch />
          {hasOfficeTechSwitch(session) && <Link className="btn secondary inline" to="/office" data-testid="office-view">Office view</Link>}
          <AccountBar />
        </header>
        <Ribbon />
        <PullToRefresh />
        <div className="page-body">{children}</div>
        {page?.back && (
          <nav className="thumbbar" aria-label="Page actions">
            <BackButton large />
            <Link className="btn secondary" to="/today" data-testid="thumb-today">Today</Link>
          </nav>
        )}
        <nav className="tabbar" aria-label="Technician">
          <Tab to="/week" label="Jobs" icon="jobs" />
          <Tab to="/route" label="Route" icon="route" />
          <Tab to="/more" label="More" icon="more" />
        </nav>
      </div>
    </div>
  )
}

export function OfficeChrome({ children }: { children: ReactNode }) {
  const { session } = useSession()
  const { data } = useData()
  const dispatcher = session?.role === 'dispatcher'
  return (
    <div className="office">
      <aside className="sidebar">
        <Logo />
        {dispatcher ? (
          <>
            <NavLink to="/office/jobs" className={({ isActive }) => (isActive ? 'active' : '')}>Jobs</NavLink>
            <NavLink to="/office/dispatch" className={({ isActive }) => (isActive ? 'active' : '')}>Dispatch</NavLink>
        <NavLink to="/office/follow-ups" className={({ isActive }) => (isActive ? 'active' : '')}>Follow-ups</NavLink>
            <NavLink to="/office/follow-ups" className={({ isActive }) => (isActive ? 'active' : '')}>Follow-ups</NavLink>
            <NavLink to="/office/route" className={({ isActive }) => (isActive ? 'active' : '')}>Routes</NavLink>
            <NavLink to="/office/customers" className={({ isActive }) => (isActive ? 'active' : '')}>Customers</NavLink>
            <NavLink to="/office/jobs/new" className={({ isActive }) => (isActive ? 'active' : '')}>New job</NavLink>
          </>
        ) : (
          <>
        <NavLink to="/office" end className={({ isActive }) => (isActive ? 'active' : '')}>Dashboard</NavLink>
        <NavLink to="/week" className={({ isActive }) => (isActive ? 'active' : '')}>Jobs</NavLink>
        <NavLink to="/office/dispatch" className={({ isActive }) => (isActive ? 'active' : '')}>Dispatch</NavLink>
        <NavLink to="/office/customers" className={({ isActive }) => (isActive ? 'active' : '')}>Customers</NavLink>
        <NavLink to="/office/jobs/new" className={({ isActive }) => (isActive ? 'active' : '')}>New job</NavLink>
        <NavLink to="/office/team" className={({ isActive }) => (isActive ? 'active' : '')}>Team</NavLink>
        <NavLink to="/office/money" className={({ isActive }) => (isActive ? 'active' : '')}>Money</NavLink>
        <NavLink to="/office/settlement" className={({ isActive }) => (isActive ? 'active' : '')}>{payoutWeekdayLabel(data?.settings.payoutWeekday)} payout</NavLink>
        <NavLink to="/office/catalog" className={({ isActive }) => (isActive ? 'active' : '')}>Service catalog</NavLink>
        <NavLink to="/office/admin" className={({ isActive }) => (isActive ? 'active' : '')}>Admin</NavLink>
        <NavLink to="/office/settings" className={({ isActive }) => (isActive ? 'active' : '')}>Settings</NavLink>
          </>
        )}
        <p className="side-contact">
          {BRAND.legalName}
          <br />
          {BRAND.phone}
          <br />
          {BRAND.email}
        </p>
      </aside>
      <div className="office-main">
        <div className="office-top">
          <RefreshButton />
          <ThemeSwitch />
          {hasOfficeTechSwitch(session) && <Link className="btn secondary inline" to="/week" data-testid="my-jobs">My jobs</Link>}
          <AccountBar />
        </div>
        <Ribbon />
        <PullToRefresh />
        {children}
      </div>
      <nav className="office-bottom" aria-label={dispatcher ? 'Dispatcher' : 'Office'}>
        {dispatcher ? (
          <>
            <Tab to="/office/jobs" label="Jobs" icon="jobs" />
            <Tab to="/office/dispatch" label="Dispatch" icon="board" />
            <Tab to="/office/route" label="Routes" icon="route" />
            <Tab to="/office/customers" label="Customers" icon="search" />
            <Tab to="/office/jobs/new" label="New job" icon="more" />
          </>
        ) : (
          <>
            <Tab to="/office" label="Home" icon="home" />
            <Tab to="/week" label="Jobs" icon="jobs" />
            <Tab to="/office/dispatch" label="Board" icon="board" />
            <Tab to="/office/customers" label="Customers" icon="search" />
            <Tab to="/office/money" label="Money" icon="money" />
            <Tab to="/office/settings" label="More" icon="more" />
          </>
        )}
      </nav>
    </div>
  )
}

function BackButton({ large = false }: { large?: boolean }) {
  const navigate = useNavigate()
  return (
    <button
      className={large ? 'btn' : 'who'}
      type="button"
      onClick={() => navigate(-1)}
      aria-label="Back"
      data-testid={large ? 'thumb-back' : 'top-back'}
    >
      Back
    </button>
  )
}

function useSheetLock(open: boolean) {
  useEffect(() => {
    if (!open) return
    const y = window.scrollY
    document.documentElement.classList.add('sheet-open')
    document.body.classList.add('sheet-open')
    document.body.style.top = `-${y}px`
    return () => {
      document.documentElement.classList.remove('sheet-open')
      document.body.classList.remove('sheet-open')
      document.body.style.top = ''
      window.scrollTo(0, y)
    }
  }, [open])
}

function roleLabel(role: string | undefined) {
  if (role === 'technician') return 'Technician'
  if (role === 'dispatcher') return 'Dispatcher'
  if (role === 'office') return 'Office'
  return 'Owner'
}

export function SignOutButton({ className = 'btn secondary inline' }: { className?: string }) {
  return (
    <button className={className} type="button" data-testid="sign-out" onClick={() => void signOut()}>
      Sign out
    </button>
  )
}

export function SignOutCard() {
  const { session } = useSession()
  return (
    <section className="card stack" data-testid="sign-out-row">
      <h2>Sign out</h2>
      <p className="muted">{session?.name} · {roleLabel(session?.role)}</p>
      <SignOutButton className="btn" />
    </section>
  )
}

function AccountBar() {
  const { session } = useSession()
  return (
    <div className="account-bar">
      <span className="account-who" data-testid="signed-in-as">{session?.name} · {roleLabel(session?.role)}</span>
      <SignOutButton />
      {!session?.token && <WhoButton />}
    </div>
  )
}

export function WhoButton() {
  const { session, setSession } = useSession()
  const { data } = useData()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const label = session?.role === 'technician' ? techShortName(session.name, 'Switch') : session?.role === 'dispatcher' ? 'Naomi' : 'Office'
  const demoSwitch = !session?.token && data.sampleData !== false
  const roster = data.demoIdentities ?? data.techs.filter((tech) => tech.active).map((tech) => ({ id: tech.id, name: tech.name, color: tech.color }))
  useSheetLock(open)

  function pick(next: Session, to: string) {
    setSession(next)
    setOpen(false)
    navigate(to)
  }

  return (
    <>
      <button className="who" type="button" onClick={() => { if (demoSwitch) setOpen(true) }} data-testid="role-switch">
        {label}
      </button>
      {open && createPortal(
        <div className="sheet-back" onClick={() => setOpen(false)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-label="Switch role" data-testid="role-switch-sheet" onClick={(event) => event.stopPropagation()}>
            <div className="sheet-head between">
              <h2>Who’s looking?</h2>
              <button className="btn ghost" type="button" data-testid="role-switch-close" onClick={() => setOpen(false)}>Close</button>
            </div>
            <div className="sheet-body" data-testid="role-switch-list">
              <p className="muted">This is a sample switch, not a password.</p>
              <button
                className="choice"
                type="button"
                data-testid="switch-owner"
                onClick={() => pick({ role: 'owner', techId: '', name: BRAND.owner }, '/office')}
              >
                <span className="dot" style={{ background: 'var(--navy)' }} />
                <span>
                  <strong>Office (Owner)</strong>
                  <span className="muted"> Dispatch, team, and money</span>
                </span>
              </button>
              <button
                className="choice"
                type="button"
                data-testid="switch-dispatcher"
                onClick={() => pick({ role: 'dispatcher', techId: '', name: 'Naomi' }, '/office/dispatch')}
              >
                <span className="dot" style={{ background: '#8A5A2B' }} />
                <span>
                  <strong>Naomi (Dispatcher)</strong>
                  <span className="muted"> Board, routes, and customers</span>
                </span>
              </button>
              {roster.map((tech) => (
                <button
                  key={tech.id}
                  className="choice"
                  type="button"
                  data-testid={`switch-${tech.id}`}
                  onClick={() => pick({ role: 'technician', techId: tech.id, name: tech.name }, '/week')}
                >
                  <span className="dot" style={{ background: tech.color }} />
                  <span>
                    <strong>{tech.name}</strong>
                    <span className="muted"> Technician</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useSheetLock(true)
  return createPortal(
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head between">
          <h2>{title}</h2>
          <button className="btn ghost" type="button" onClick={onClose}>Close</button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>,
    document.body,
  )
}

export function Receipt({
  name,
  lines,
  amount,
  tip,
  surcharge = 0,
  disclosureVisible,
  method,
  when,
  reference,
  last4,
}: {
  name: string
  lines: { name: string; price: number; description?: string }[]
  amount: number
  tip: number
  surcharge?: number
  surchargePercent?: number
  disclosureVisible?: boolean
  method: string
  when: string
  reference: string
  last4?: string
}) {
  return (
    <article className="receipt">
      <p className="tiny">Test receipt</p>
      <Logo small />
      <strong>{name}</strong>
      {lines.map((line) => (
        <div key={line.name}>
          <div className="between">
            <span>{line.name}</span>
            <span className="money">${line.price.toFixed(2)}</span>
          </div>
          {line.description ? <p className="small muted keep-lines">{line.description}</p> : null}
        </div>
      ))}
      {disclosureVisible && surcharge > 0 ? (
        <ReceiptSurchargeLines visible amount={amount} surcharge={surcharge} total={amount + surcharge + tip} />
      ) : (
        <>
          <div className="between"><span>Job amount</span><span className="money">${amount.toFixed(2)}</span></div>
          <div className="between"><span>Tip</span><span className="money">${tip.toFixed(2)}</span></div>
          <div className="between"><strong>Total</strong><strong className="money">${(amount + surcharge + tip).toFixed(2)}</strong></div>
        </>
      )}
      <p>{method}</p>
      {last4 ? <p>Sample card ending {last4}</p> : null}
      <p className="muted">{when}</p>
      <p className="muted">{reference}</p>
      <p className="small">No money moved. This is sample data.</p>
      <ContactLine />
    </article>
  )
}

export function Loading() {
  return (
    <div className="welcome">
      <div className="welcome-inner">
        <Logo />
        <p>Loading the sample day…</p>
      </div>
    </div>
  )
}

export function ActionError({ message, testId }: { message: string | null | undefined; testId?: string }) {
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (!message || !ref.current) return
    ref.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    ref.current.focus()
  }, [message])
  if (!message) return null
  return <p className="error" role="alert" tabIndex={-1} ref={ref} data-testid={testId ?? 'action-error'}>{message}</p>
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const signIn = signInRequiredMessage(message)
  return (
    <div className="welcome">
      <div className="welcome-inner">
        <Logo />
        <h1>{signIn ? 'Sign in is required' : 'The app didn’t load'}</h1>
        <p className="error">{message}</p>
        {signIn
          ? <a className="btn" href="/google-sign-in" data-testid="sign-in-google">Sign in with Google</a>
          : <button className="btn" type="button" onClick={onRetry}>Try again</button>}
      </div>
    </div>
  )
}
