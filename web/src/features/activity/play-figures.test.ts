import { expect, test } from 'vitest'
import { lastPlayedParts, percentOf, recentOf, shareInWords, tierOf } from './play-figures'

const day = (date: string, seconds = 3600) => ({ date, seconds, sessions: 1 })

test('the first of many counts, and only the last makes it whole', () => {
  expect([0, 1, 154, 155].map((unlocked) => percentOf(unlocked, 155))).toEqual([0, 1, 99, 100])
  expect(percentOf(0, 0)).toBe(0)
})

test('the last days end today, with a slot for each', () => {
  const days = [day('2026-09-28'), day('2026-10-01', 60), day('2026-10-03', 120)]
  expect(recentOf(days, '2026-10-03', 4)).toEqual([0, 60, 0, 120])
})

test('the last session is told in days, with the number on its own', () => {
  const now = new Date(2026, 9, 3, 9, 0).getTime()
  const at = (day: number, hour: number) => lastPlayedParts(new Date(2026, 9, day, hour).getTime(), now)
  expect(at(3, 0)).toEqual({ value: 'Today', unit: null })
  expect(at(2, 23)).toEqual({ value: 'Yesterday', unit: null })
  expect(at(1, 8)).toEqual({ value: '2', unit: 'days ago' })
  expect(lastPlayedParts(null, now)).toEqual({ value: 'Never', unit: null })
})

test('how many players have an achievement is told in small numbers', () => {
  const told = (shares: number[]) => shares.map(shareInWords)
  expect(told([0, 0.1, 2.5, 7.5, 19.9])).toEqual(['Hardly any', '1 in 1,000', '1 in 40', '1 in 13', '1 in 5'])
  expect(told([22, 39.5, 76.5, 88, 95.1])).toEqual(['1 in 5', '2 in 5', '3 in 4', '9 in 10', 'Nearly all'])
})

test('an achievement is only rare when it is known that few players have it', () => {
  expect([0, 2.9, 3, 9.9, 10, 34.9, 35, null].map(tierOf)).toEqual([
    'unique',
    'unique',
    'elite',
    'elite',
    'rare',
    'rare',
    'common',
    'common',
  ])
})
