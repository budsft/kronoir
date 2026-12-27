import { expect, test } from 'vitest'
import { steamParts } from './steam'

const steam = (score: number, label: string, total: number) => ({
  appId: 1,
  percent: 80,
  score,
  label,
  total,
})

test('a card has the verdict of Steam and a short count, and never a percentage', () => {
  expect(steamParts(steam(8, 'Very Positive', 36_214))).toEqual({ verdict: 'Very Positive', count: '36K' })
  expect(steamParts(steam(6, 'Mostly Positive', 5_208)).count).toBe('5.2K')
  expect(steamParts(steam(9, 'Overwhelmingly Positive', 504_246)).count).toBe('504K')
})

test('too few reviews for a verdict are only counted', () => {
  expect(steamParts(steam(0, '1 user reviews', 1))).toEqual({ verdict: null, count: '1 review' })
  expect(steamParts(steam(0, '7 user reviews', 7))).toEqual({ verdict: null, count: '7 reviews' })
})
