import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { techCalendarBounds, weekRange } from '../shared/format.ts'
import { canOpenWeek, clampWeekStart, dayInWeek, shiftWeek, swipeWeekDirection, weekDays, weekStartOf } from '../shared/jobWeek.ts'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

describe('job week calendar', () => {
  test('a week runs Monday through Sunday and technicians stay on three weeks', () => {
    assert.equal(weekStartOf('2026-12-27'), '2026-12-21')
    assert.deepEqual(weekDays('2026-12-21'), ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'])
    assert.equal(weekRange('2026-12-27').end, '2026-12-27')
    assert.equal(techCalendarBounds('2026-12-27').start, '2026-12-14')
    assert.equal(techCalendarBounds('2026-12-27').end, '2027-01-03')
    assert.equal(canOpenWeek('2026-12-14', '2026-12-27', true), true)
    assert.equal(canOpenWeek('2026-12-28', '2026-12-27', true), true)
    assert.equal(canOpenWeek('2026-12-07', '2026-12-27', true), false)
    assert.equal(canOpenWeek('2027-01-04', '2026-12-27', true), false)
    assert.equal(canOpenWeek('2026-01-05', '2026-12-27', false), true)
    assert.equal(clampWeekStart('2026-01-05', '2026-12-27', true), '2026-12-14')
    assert.equal(clampWeekStart('2027-02-01', '2026-12-27', true), '2026-12-28')
    assert.equal(dayInWeek('2026-12-21', '2026-12-27'), '2026-12-27')
    assert.equal(dayInWeek('2026-12-28', '2026-12-27'), '2026-12-28')
    assert.equal(shiftWeek('2026-12-21', 1), '2026-12-28')
    assert.equal(swipeWeekDirection(-50), 1)
    assert.equal(swipeWeekDirection(50), -1)
    assert.equal(swipeWeekDirection(10), 0)
  })

  test('the Jobs page opens on the week calendar and the change-order note waits for save', () => {
    const jobs = readFileSync(path.join(root, 'src/job.tsx'), 'utf8')
    const week = readFileSync(path.join(root, 'src/jobWeek.tsx'), 'utf8')
    const ui = readFileSync(path.join(root, 'src/ui.tsx'), 'utf8')
    const change = readFileSync(path.join(root, 'src/changeOrder.tsx'), 'utf8')
    assert.match(jobs, /mode === 'week' && <JobWeek \/>/)
    assert.match(jobs, /to="\/today"/)
    assert.match(ui, /<Tab to="\/week" label="Jobs"/)
    assert.match(week, /data-testid="week-strip"/)
    assert.match(week, /data-testid="week-grid"/)
    assert.match(week, /data-testid="week-jump"/)
    assert.match(week, /This week/)
    assert.match(week, /RouteMap/)
    assert.match(week, /ShowUpCard/)
    assert.match(week, /swipeWeekDirection/)
    assert.match(change, /Change an item before saving\./)
    assert.equal(change.includes('Change at least one item before saving a change order.'), false)
  })
})
