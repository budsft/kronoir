import { describe, expect, test } from 'vitest'
import { addDays, ago, ahead, daysBetween, localDate } from './dates'
import { datesOf, parsePeriod, periodOf, shiftPeriod } from './periods'

describe('dates', () => {
  test('arithmetic ignores daylight saving', () => {
    expect(addDays('2026-10-24', 3)).toBe('2026-10-27')
    expect(daysBetween('2026-03-01', '2026-04-01')).toBe(31)
    expect(localDate(new Date(2026, 11, 24, 23, 59).getTime())).toBe('2026-12-24')
  })

  test('relative wording', () => {
    expect([0, 1, 5, 45, 46, 364, 365, 800].map(ago)).toEqual([
      'today',
      'yesterday',
      '5 days ago',
      '45 days ago',
      '1 month ago',
      '12 months ago',
      '1 year ago',
      '2 years ago',
    ])
    expect([0, 1, 60, 90].map(ahead)).toEqual(['today', 'tomorrow', 'in 60 days', 'in 3 months'])
  })
})

describe('periods', () => {
  test('addresses are validated', () => {
    expect(parsePeriod('anime', '2026', 'fall')).toEqual({ year: 2026, period: 4 })
    expect(parsePeriod('movie', '2026', '10')).toEqual({ year: 2026, period: 10 })
    for (const [media, year, slug] of [
      ['anime', '2026', '10'],
      ['movie', '2026', 'fall'],
      ['movie', '2026', '13'],
      ['tv', '1960', '1'],
      ['tv', 'soon', '1'],
      ['tv', '2026', '1.5'],
    ] as const) {
      expect(parsePeriod(media, year, slug)).toBeNull()
    }
  })

  test('moving crosses years', () => {
    expect(shiftPeriod('anime', { year: 2026, period: 4 }, 1)).toEqual({ year: 2027, period: 1 })
    expect(shiftPeriod('tv', { year: 2026, period: 1 }, -1)).toEqual({ year: 2025, period: 12 })
    expect(periodOf('anime', '2026-12-24')).toEqual({ year: 2026, period: 4 })
  })

  test('a season lists every day', () => {
    const dates = datesOf('2026-10-01', '2027-01-01')
    expect([dates.length, dates[0], dates.at(-1)]).toEqual([92, '2026-10-01', '2026-12-31'])
  })
})
