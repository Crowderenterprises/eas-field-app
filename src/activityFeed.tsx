import { useState } from 'react'
import { activityRows, easternDayLabel } from '../shared/activityFeed.ts'
import { useData } from './data.tsx'

/**
 * Job activity for the office screens: only today's entries (Eastern day), newest first,
 * each with its time. Older entries stay stored and open with "Show earlier".
 */
export function ActivityFeed({ jobId }: { jobId: string | undefined }) {
  const { data } = useData()
  const [showEarlier, setShowEarlier] = useState(false)
  if (!jobId) return null
  const rows = activityRows(data.activity.filter((item) => item.jobId === jobId), data.today)
  const todays = rows.filter((row) => row.today)
  const earlier = rows.filter((row) => !row.today)
  if (rows.length === 0) return null
  const shown = showEarlier ? rows : todays
  return (
    <section className="stack" data-testid="activity-feed">
      <h2>Activity</h2>
      {todays.length === 0 && !showEarlier && <p className="muted small">No activity yet today.</p>}
      {shown.map((row) => (
        <p key={row.id} className="muted activity-row" data-testid="activity-row">
          <span className="activity-time">{row.today ? row.time : `${easternDayLabel(row.day)}, ${row.time}`}</span>
          <span>{row.text}</span>
        </p>
      ))}
      {earlier.length > 0 && (
        <button className="btn ghost" type="button" data-testid="activity-earlier" onClick={() => setShowEarlier((value) => !value)}>
          {showEarlier ? 'Hide earlier activity' : `Show earlier (${earlier.length})`}
        </button>
      )}
    </section>
  )
}
