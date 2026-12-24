import { expect, test } from 'vitest'
import { levelOf, scaleOf, yearOf, yearsOf } from './play-days'

const day = (date: string, hours: number) => ({ date, seconds: hours * 3600, sessions: 1 })

test('a year has a slot for every day', () => {
  const days = [day('2027-12-31', 1), day('2028-02-29', 3.5)]
  expect(yearOf(days, 2028)).toHaveLength(366)
  expect(yearOf(days, 2028)[59]).toEqual(days[1])
  expect(yearOf(days, 2027).at(-1)).toEqual(days[0])
  expect(yearsOf(days, 2029)).toEqual([2029, 2028, 2027])
})

test('the scale ends on a round step and the calendar has four levels', () => {
  expect(scaleOf([])).toBe(1)
  expect(scaleOf([day('2028-02-29', 3.5)])).toBe(4)
  expect(scaleOf([day('2028-02-29', 20)])).toBe(24)
  expect([0, 0.2, 1, 2.5, 4].map((hours) => levelOf(day('2028-01-01', hours), 4))).toEqual([0, 1, 1, 3, 4])
})
