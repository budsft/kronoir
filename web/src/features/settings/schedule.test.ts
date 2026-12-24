import { expect, test } from 'vitest'
import { describeSchedule, duration, toKind, until } from './schedule'

test('schedules read like sentences', () => {
  expect(describeSchedule({ kind: 'interval', minutes: 60 })).toBe('Every hour')
  expect(describeSchedule({ kind: 'interval', minutes: 90 })).toBe('Every 90 minutes')
  expect(describeSchedule({ kind: 'interval', minutes: 360 })).toBe('Every 6 hours')
  expect(describeSchedule({ kind: 'weekly', day: 'sunday', at: '04:30' })).toBe('Every Sunday at 04:30')
})

test('switching the kind keeps the time', () => {
  const daily = toKind({ kind: 'weekly', day: 'friday', at: '21:15' }, 'daily')
  expect(daily).toEqual({ kind: 'daily', at: '21:15' })
  expect(toKind(daily, 'weekly')).toEqual({ kind: 'weekly', day: 'sunday', at: '21:15' })
  expect(toKind({ kind: 'interval', minutes: 60 }, 'daily')).toEqual({ kind: 'daily', at: '04:00' })
})

test('times ahead and durations', () => {
  expect([0, 90_000, 3 * 3_600_000, 50 * 3_600_000].map((ms) => until(ms, 0))).toEqual([
    'now',
    'in 2 minutes',
    'in 3 hours',
    'in 2 days',
  ])
  expect([200, 12_300, 185_000, 120_000].map(duration)).toEqual([
    'under a second',
    '12 s',
    '3 min 5 s',
    '2 min',
  ])
})
