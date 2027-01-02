import { addDays, weekRange } from './format.ts'

export const PAYOUT_WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const
export type PayoutWeekday = typeof PAYOUT_WEEKDAYS[number]

export function normalizePayoutWeekday(value: unknown): PayoutWeekday {
  const weekday = String(value ?? 'monday').trim().toLowerCase()
  return (PAYOUT_WEEKDAYS as readonly string[]).includes(weekday) ? weekday as PayoutWeekday : 'monday'
}

export function payoutWeekdayLabel(value: unknown): string {
  const weekday = normalizePayoutWeekday(value)
  return weekday.slice(0, 1).toUpperCase() + weekday.slice(1)
}

function weekdayIndex(isoDate: string): number {
  const [year, month, day] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay()
}

function weekdayNumber(weekday: PayoutWeekday): number {
  return PAYOUT_WEEKDAYS.indexOf(weekday)
}

/** The payout day after a Monday–Sunday pay week. Default Monday is the day after that Sunday. */
export function payoutDateForWeek(weekEnd: string, weekday: unknown = 'monday'): string {
  const target = weekdayNumber(normalizePayoutWeekday(weekday))
  const end = weekdayIndex(weekEnd)
  let delta = (target - end + 7) % 7
  if (delta === 0) delta = 7
  return addDays(weekEnd, delta)
}

export function previousPayWeek(today: string): { start: string; end: string } {
  const current = weekRange(today)
  return weekRange(addDays(current.start, -1))
}

/** On the payout weekday, the week being paid is the Monday–Sunday week that just ended. */
export function settlementWeek(today: string, weekday: unknown = 'monday') {
  const payoutWeekday = normalizePayoutWeekday(weekday)
  const current = weekRange(today)
  const week = weekdayIndex(today) === weekdayNumber(payoutWeekday) ? previousPayWeek(today) : current
  return {
    start: week.start,
    end: week.end,
    payoutDate: payoutDateForWeek(week.end, payoutWeekday),
    payoutWeekday,
  }
}
