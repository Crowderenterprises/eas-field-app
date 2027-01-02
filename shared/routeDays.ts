import { addDays, eachDate, weekRange } from './format.ts'

/** Monday of this week through Sunday of next week. */
export function routeStripDays(today: string): string[] {
  const start = weekRange(today).start
  return eachDate(start, addDays(start, 13))
}

/** Today when it has jobs; otherwise the next later day that has jobs. */
export function defaultRouteDate(today: string, datesWithJobs: string[]): string {
  if (datesWithJobs.includes(today)) return today
  const next = datesWithJobs.filter((date) => date > today).sort()[0]
  return next ?? today
}
