import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { BRAND } from '../shared/brand.ts'
import { PAY_LABEL, STATUS_LABEL } from '../shared/format.ts'
import type { JobPayState, JobStatus } from '../shared/types.ts'
import { useData } from './data.tsx'
import { useSession, type Session } from './session.tsx'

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
  return <img className={small ? 'logo-sm' : 'logo'} src="/logo.png" alt="Express Air Solutions" />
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

export function PayChip({ state }: { state: JobPayState }) {
  return <span className={`chip pay-${state}`}>{PAY_LABEL[state]}</span>
}

export function Icon({ name }: { name: 'jobs' | 'route' | 'clock' | 'more' | 'home' | 'board' | 'money' | 'team' }) {
  const paths: Record<typeof name, ReactNode> = {
    jobs: <><rect x="6" y="4" width="12" height="16" rx="2" /><path d="M9 4.5h6v2H9zM8 10h8M8 14h6" /></>,
    route: <><path d="M12 21s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10z" /><circle cx="12" cy="11" r="2" /></>,
    clock: <><circle cx="12" cy="12" r="8" /><path d="M12 8v5l3 2" /></>,
    more: <path d="M5 7h14M5 12h14M5 17h14" />,
    home: <path d="M4 11.5 12 5l8 6.5V20H4zM10 20v-6h4v6" />,
    board: <><rect x="3" y="4" width="5" height="16" rx="1" /><rect x="10" y="4" width="5" height="10" rx="1" /><rect x="17" y="4" width="4" height="13" rx="1" /></>,
    money: <><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M3 10h18M7 15h4" /></>,
    team: <><circle cx="9" cy="9" r="3" /><circle cx="16" cy="10" r="2.2" /><path d="M4 19c1-3 2.8-4.5 5-4.5S13 16 14 19M14 19c.4-2 1.5-3.2 3.2-3.2 1.6 0 2.8 1 3.3 3.2" /></>,
  }
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      {paths[name]}
    </svg>
  )
}

function Tab({ to, label, icon }: { to: string; label: string; icon: 'jobs' | 'route' | 'clock' | 'more' | 'home' | 'board' | 'money' | 'team' }) {
  return (
    <NavLink to={to} className={({ isActive }) => (isActive ? 'active' : '')}>
      <Icon name={icon} />
      {label}
    </NavLink>
  )
}

export function TechChrome({ children }: { children: ReactNode }) {
  const page = useContext(PageCtx)
  return (
    <div className="stage">
      <div className="phone">
        <header className="topbar">
          {page?.back ? <BackButton /> : <Logo small />}
          <h1>{page?.title ?? 'Express Air'}</h1>
          <WhoButton />
        </header>
        <div className="ribbon">Sample data · nothing is sent or charged</div>
        <div className="scroll">{children}</div>
        <nav className="tabbar" aria-label="Technician">
          <Tab to="/today" label="Jobs" icon="jobs" />
          <Tab to="/route" label="Route" icon="route" />
          <Tab to="/clock" label="Clock" icon="clock" />
          <Tab to="/more" label="More" icon="more" />
        </nav>
      </div>
    </div>
  )
}

export function OfficeChrome({ children }: { children: ReactNode }) {
  return (
    <div className="office">
      <aside className="sidebar">
        <div className="logo-plate">
          <Logo />
        </div>
        <NavLink to="/office" end className={({ isActive }) => (isActive ? 'active' : '')}>Dashboard</NavLink>
        <NavLink to="/office/dispatch" className={({ isActive }) => (isActive ? 'active' : '')}>Dispatch</NavLink>
        <NavLink to="/office/jobs/new" className={({ isActive }) => (isActive ? 'active' : '')}>New job</NavLink>
        <NavLink to="/office/team" className={({ isActive }) => (isActive ? 'active' : '')}>Team</NavLink>
        <NavLink to="/office/money" className={({ isActive }) => (isActive ? 'active' : '')}>Money</NavLink>
        <NavLink to="/office/settlement" className={({ isActive }) => (isActive ? 'active' : '')}>Sunday settlement</NavLink>
        <NavLink to="/office/catalog" className={({ isActive }) => (isActive ? 'active' : '')}>Service catalog</NavLink>
        <NavLink to="/office/settings" className={({ isActive }) => (isActive ? 'active' : '')}>Settings</NavLink>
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
          <WhoButton />
        </div>
        <div className="ribbon">Sample data · nothing is sent or charged</div>
        {children}
      </div>
      <nav className="office-bottom" aria-label="Office">
        <Tab to="/office" label="Home" icon="home" />
        <Tab to="/office/dispatch" label="Board" icon="board" />
        <Tab to="/office/money" label="Money" icon="money" />
        <Tab to="/office/settings" label="More" icon="more" />
      </nav>
    </div>
  )
}

function BackButton() {
  const navigate = useNavigate()
  return (
    <button className="who" type="button" onClick={() => navigate(-1)} aria-label="Back">
      Back
    </button>
  )
}

export function WhoButton() {
  const { session, setSession } = useSession()
  const { data } = useData()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const label = session?.role === 'owner' ? 'Office' : session?.name.split(' ')[0] ?? 'Switch'

  function pick(next: Session, to: string) {
    setSession(next)
    setOpen(false)
    navigate(to)
  }

  return (
    <>
      <button className="who" type="button" onClick={() => setOpen(true)} data-testid="role-switch">
        {label}
      </button>
      {open && (
        <div className="sheet-back" onClick={() => setOpen(false)}>
          <div className="sheet stack" role="dialog" aria-label="Switch role" onClick={(event) => event.stopPropagation()}>
            <h2>Who’s looking?</h2>
            <p className="muted">This is a demo switch, not a password. The published app uses Grok sign-in.</p>
            <button
              className="choice"
              type="button"
              onClick={() => pick({ role: 'owner', techId: '', name: BRAND.owner }, '/office')}
            >
              <span className="dot" style={{ background: 'var(--navy)' }} />
              <span>
                <strong>{BRAND.owner}</strong>
                <span className="muted"> Office · dispatch, team, and money</span>
              </span>
            </button>
            {data.techs.filter((tech) => tech.active).map((tech) => (
              <button
                key={tech.id}
                className="choice"
                type="button"
                onClick={() => pick({ role: 'technician', techId: tech.id, name: tech.name }, '/today')}
              >
                <span className="dot" style={{ background: tech.color }} />
                <span>
                  <strong>{tech.name}</strong>
                  <span className="muted"> Technician · {Math.round(tech.commissionRate * 100)}% commission</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet stack" role="dialog" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <div className="between">
          <h2>{title}</h2>
          <button className="btn ghost" type="button" onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function FakeQr() {
  const cells = 21
  const bits: boolean[] = []
  let n = 11
  for (let i = 0; i < cells * cells; i++) {
    n = (n * 13 + i * 7) % 97
    bits.push(n % 3 === 0)
  }
  const finder = (ox: number, oy: number) => {
    for (let y = 0; y < 7; y++) {
      for (let x = 0; x < 7; x++) {
        const edge = x === 0 || y === 0 || x === 6 || y === 6 || (x >= 2 && x <= 4 && y >= 2 && y <= 4)
        bits[(oy + y) * cells + (ox + x)] = edge
      }
    }
  }
  finder(0, 0)
  finder(14, 0)
  finder(0, 14)
  for (let y = 8; y < 13; y++) {
    for (let x = 0; x < cells; x++) bits[y * cells + x] = false
  }
  const size = 210
  const cell = size / cells
  return (
    <svg className="fake-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Placeholder Zelle code. Not a real payment code.">
      <rect width={size} height={size} fill="white" />
      {bits.map((on, index) =>
        on ? (
          <rect
            key={index}
            x={(index % cells) * cell}
            y={Math.floor(index / cells) * cell}
            width={cell - 0.4}
            height={cell - 0.4}
            fill="#1B354B"
          />
        ) : null,
      )}
      <rect x="18" y="86" width="174" height="36" rx="6" fill="white" />
      <text x="105" y="110" textAnchor="middle" fontFamily="Outfit, sans-serif" fontSize="18" fontWeight="700" fill="#9A3412">
        TEST
      </text>
    </svg>
  )
}

export function Receipt({
  name,
  lines,
  amount,
  tip,
  method,
  when,
  reference,
  last4,
}: {
  name: string
  lines: { name: string; price: number }[]
  amount: number
  tip: number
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
        <div className="between" key={line.name}>
          <span>{line.name}</span>
          <span className="money">${line.price.toFixed(2)}</span>
        </div>
      ))}
      <div className="between"><span>Job amount</span><span className="money">${amount.toFixed(2)}</span></div>
      <div className="between"><span>Tip</span><span className="money">${tip.toFixed(2)}</span></div>
      <div className="between"><strong>Total</strong><strong className="money">${(amount + tip).toFixed(2)}</strong></div>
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

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="welcome">
      <div className="welcome-inner">
        <Logo />
        <h1>The demo didn’t load</h1>
        <p className="error">{message}</p>
        <button className="btn" type="button" onClick={onRetry}>Try again</button>
      </div>
    </div>
  )
}
