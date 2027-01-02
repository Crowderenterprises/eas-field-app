import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { addDays, formatDay, formatTime, techCalendarBounds, weekdayShort } from '../shared/format.ts'
import { canOpenWeek, clampWeekStart, dayInWeek, shiftWeek, swipeWeekDirection, weekDays, weekStartOf } from '../shared/jobWeek.ts'
import { techHome } from '../shared/homePrivacy.ts'
import { techShortName } from '../shared/names.ts'
import type { Job } from '../shared/types.ts'
import { useData } from './data.tsx'
import { JobCard } from './job.tsx'
import { RouteMap, scrollToStop } from './routeMap.tsx'
import { useSession } from './session.tsx'
import { ShowUpCard } from './showUp.tsx'

function officeViewer(role: string | null | undefined) {
  return role === 'owner' || role === 'office'
}

export function JobWeek() {
  const { data } = useData()
  const { session } = useSession()
  const office = officeViewer(session?.role)
  const limited = session?.role === 'technician'
  const [weekStart, setWeekStart] = useState(() => weekStartOf(data.today))
  const [selectedDay, setSelectedDay] = useState(data.today)
  const [techFilter, setTechFilter] = useState('all')
  const [list, setList] = useState(false)
  const [selectedId, setSelectedId] = useState('')
  const [legs, setLegs] = useState<Record<string, string>>({})
  const [homeDrive, setHomeDrive] = useState('')
  const swipeX = useRef<number | null>(null)
  const dayButton = useRef<HTMLButtonElement | null>(null)

  const days = weekDays(weekStart)
  const bounds = techCalendarBounds(data.today)
  const canPrev = canOpenWeek(shiftWeek(weekStart, -1), data.today, limited)
  const canNext = canOpenWeek(shiftWeek(weekStart, 1), data.today, limited)

  let jobs = data.jobs.filter((job) => job.status !== 'cancelled')
  if (session?.role === 'technician') jobs = jobs.filter((job) => job.techId === session.techId)
  if (limited) jobs = jobs.filter((job) => job.date >= bounds.start && job.date <= bounds.end)
  if (office && techFilter !== 'all') jobs = jobs.filter((job) => (techFilter === 'none' ? !job.techId : job.techId === techFilter))
  jobs.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))

  const dayJobs = jobs.filter((job) => job.date === selectedDay)
  const weekJobs = jobs.filter((job) => job.date >= weekStart && job.date <= addDays(weekStart, 6))
  const homeTechId = session?.role === 'technician' ? session.techId : office && techFilter !== 'all' && techFilter !== 'none' ? techFilter : null
  const home = techHome(data.techs.find((tech) => tech.id === homeTechId))

  function openWeek(nextStart: string, preferredDay = data.today) {
    const start = clampWeekStart(nextStart, data.today, limited)
    setWeekStart(start)
    setSelectedDay(dayInWeek(start, preferredDay))
    setSelectedId('')
  }

  function moveWeek(direction: -1 | 1) {
    const next = shiftWeek(weekStart, direction)
    if (!canOpenWeek(next, data.today, limited)) return
    openWeek(next, weekDays(next).includes(data.today) ? data.today : next)
  }

  useEffect(() => {
    dayButton.current?.scrollIntoView({ inline: 'center', block: 'nearest' })
  }, [selectedDay, weekStart])

  useEffect(() => {
    setSelectedId('')
    setLegs({})
    setHomeDrive('')
  }, [selectedDay, techFilter, weekStart])

  return (
    <section className="stack week-calendar" data-testid="week-calendar">
      <div className="week-toolbar">
        <button className="btn secondary inline" type="button" data-testid="week-prev" aria-label="Previous week" disabled={!canPrev} onClick={() => moveWeek(-1)}>←</button>
        <strong data-testid="week-range">{formatDay(weekStart, false)} – {formatDay(addDays(weekStart, 6), false)}</strong>
        <button className="btn secondary inline" type="button" data-testid="week-next" aria-label="Next week" disabled={!canNext} onClick={() => moveWeek(1)}>→</button>
      </div>
      <div className="week-toolbar">
        <button className="btn secondary inline" type="button" data-testid="week-this" onClick={() => openWeek(weekStartOf(data.today), data.today)}>This week</button>
        <button className="btn secondary inline" type="button" data-testid="week-list-toggle" onClick={() => setList((value) => !value)}>{list ? 'Calendar' : 'List'}</button>
        {office && (
          <label className="week-jump">Jump to date
            <input
              type="date"
              data-testid="week-jump"
              value={selectedDay}
              onChange={(event) => {
                const date = event.target.value
                if (!date) return
                openWeek(weekStartOf(date), date)
              }}
            />
          </label>
        )}
      </div>
      {office && (
        <div className="chips" data-testid="week-tech-filter">
          <button type="button" className={techFilter === 'all' ? 'chip selected' : 'chip'} onClick={() => setTechFilter('all')}>All</button>
          <button type="button" className={techFilter === 'none' ? 'chip selected' : 'chip'} onClick={() => setTechFilter('none')}>Unassigned</button>
          {data.techs.map((tech) => (
            <button key={tech.id} type="button" className={techFilter === tech.id ? 'chip selected' : 'chip'} onClick={() => setTechFilter(tech.id)}>
              <span className="week-tech-dot" style={{ background: tech.color }} />
              {techShortName(tech.name)}
            </button>
          ))}
        </div>
      )}
      <div
        className="week-strip"
        data-testid="week-strip"
        onPointerDown={(event) => { swipeX.current = event.clientX }}
        onPointerUp={(event) => {
          if (swipeX.current == null) return
          const direction = swipeWeekDirection(event.clientX - swipeX.current)
          swipeX.current = null
          if (direction) moveWeek(direction)
        }}
      >
        {days.map((day) => {
          const count = jobs.filter((job) => job.date === day).length
          const dots = Math.min(count, 4)
          return (
            <button
              key={day}
              ref={day === selectedDay ? dayButton : undefined}
              type="button"
              className={day === selectedDay ? 'week-day selected' : 'week-day'}
              data-testid={`week-day-${day}`}
              onClick={() => { setSelectedDay(day); setSelectedId('') }}
            >
              <span>{weekdayShort(day)}</span>
              <strong>{Number(day.slice(8))}</strong>
              <span className="week-dots" aria-label={`${count} jobs`}>
                {Array.from({ length: dots }, (_, index) => <i key={index} />)}
                {count > 4 && <em>{count}</em>}
              </span>
            </button>
          )
        })}
      </div>
      {!list && (
        <div className="week-grid" data-testid="week-grid">
          {days.map((day) => (
            <section key={day} className={day === selectedDay ? 'week-col selected' : 'week-col'}>
              <button type="button" className="week-col-head" onClick={() => { setSelectedDay(day); setSelectedId('') }}>
                {weekdayShort(day)} {Number(day.slice(8))}
              </button>
              {jobs.filter((job) => job.date === day).map((job) => <WeekBlock key={job.id} job={job} office={office} />)}
            </section>
          ))}
        </div>
      )}
      {list ? (
        <div className="stack" data-testid="week-list">
          {days.map((day) => {
            const listJobs = weekJobs.filter((job) => job.date === day)
            if (listJobs.length === 0) return null
            return (
              <section className="stack" key={day}>
                <h2>{formatDay(day)}</h2>
                {listJobs.map((job) => <JobCard key={job.id} job={job} />)}
              </section>
            )
          })}
          {weekJobs.length === 0 && <p className="muted">No jobs this week.</p>}
        </div>
      ) : (
        <section className="stack" data-testid="week-day-jobs">
          <h2>{formatDay(selectedDay)}</h2>
          {dayJobs.length === 0 && <p className="muted">No jobs this day.</p>}
          {dayJobs.length > 0 && (
            <RouteMap
              jobs={dayJobs}
              customers={data.customers}
              selectedId={selectedId}
              home={home}
              onSelect={(jobId) => {
                setSelectedId(jobId)
                scrollToStop(jobId, 'show')
              }}
              onLegs={setLegs}
              onHomeDrive={setHomeDrive}
            />
          )}
          {dayJobs.map((job) => <ShowUpCard key={job.id} job={job} highlighted={selectedId === job.id} legLabel={legs[job.id]} />)}
          {dayJobs.length > 0 && homeDrive && <p className="small" data-testid="drive-home">{homeDrive}</p>}
        </section>
      )}
    </section>
  )
}

function WeekBlock({ job, office }: { job: Job; office: boolean }) {
  const { data } = useData()
  const { session } = useSession()
  const customer = data.customers.find((item) => item.id === job.customerId)
  const tech = data.techs.find((item) => item.id === job.techId)
  const hideBrush = session?.role === 'technician'
  return (
    <Link
      to={`/jobs/${job.id}`}
      className={`week-block job-open-card st-${job.status}`}
      data-testid={`week-block-${job.id}`}
      style={office && tech ? { borderLeftColor: tech.color } : undefined}
    >
      <strong>{techShortName(customer?.name, 'Customer')}</strong>
      <span>{customer?.neighborhood}</span>
      <span>{formatTime(job.start)}</span>
      {office && !job.techId && <span>Unassigned</span>}
      {!hideBrush && job.source === 'mister_brush' && <span>Mister Brush</span>}
    </Link>
  )
}
