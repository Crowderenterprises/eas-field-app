import { addDays, techCalendarBounds, weekRange } from './format.ts'

export function weekDays(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addDays(weekStart, index))
}

export function weekStartOf(date: string): string {
  return weekRange(date).start
}

export function shiftWeek(weekStart: string, direction: -1 | 1): string {
  return addDays(weekStart, direction * 7)
}

/** Office and owner can move without a limit. A technician stays inside last, this, and next week. */
export function canOpenWeek(weekStart: string, today: string, limited: boolean): boolean {
  if (!limited) return true
  const bounds = techCalendarBounds(today)
  const end = addDays(weekStart, 6)
  return weekStart >= bounds.start && end <= bounds.end
}

export function clampWeekStart(weekStart: string, today: string, limited: boolean): string {
  if (!limited) return weekStart
  const bounds = techCalendarBounds(today)
  if (weekStart < bounds.start) return bounds.start
  const lastStart = addDays(bounds.end, -6)
  if (weekStart > lastStart) return lastStart
  return weekStart
}

export function dayInWeek(weekStart: string, preferred: string): string {
  const days = weekDays(weekStart)
  if (days.includes(preferred)) return preferred
  return days[0] ?? weekStart
}

/** Swipe left moves to the next week. Swipe right moves to the previous week. */
export function swipeWeekDirection(deltaX: number, threshold = 40): -1 | 0 | 1 {
  if (deltaX <= -threshold) return 1
  if (deltaX >= threshold) return -1
  return 0
}
