import { describe, expect, test } from 'vitest'
import type { DateField, ProgressItem } from '~/api/types'
import { DAY } from '~/lib/dates'
import { dateParts, playtime, playtimeInWords, playtimeShort, progressLabel } from './labels'

const now = new Date(2026, 9, 10, 12).getTime()

const item = (extra: Partial<ProgressItem> = {}): ProgressItem => ({
  media: 'anime',
  id: 1,
  title: 'Slow Light',
  imageUrl: null,
  tint: null,
  status: 'watching',
  group: 'current',
  addedAt: now - 40 * DAY,
  startedAt: now - DAY,
  completedAt: null,
  releasedOn: '2026-10-01',
  endedOn: null,
  seasonNumber: null,
  airsToday: false,
  nextAiringAt: null,
  activity: null,
  ...extra,
})

const label = (field: DateField, extra?: Partial<ProgressItem>, format: 'relative' | 'exact' = 'relative') =>
  progressLabel(item(extra), { field, format }, now)

describe('progressLabel', () => {
  test('past and future dates read naturally', () => {
    expect(label('started')).toBe('Started yesterday')
    expect(label('added')).toBe('Added 40 days ago')
    expect(label('released')).toBe('Released 9 days ago')
    expect(label('upcoming', { releasedOn: '2026-10-12' })).toBe('Releases in 2 days')
    expect(label('upcoming', { releasedOn: '2026-10-10' })).toBe('Released today')
    expect(label('released', { releasedOn: null })).toBe('No release date')
    expect(label('released', {}, 'exact')).toMatch(/^Released .*2026$/)
  })

  test('outcomes are named', () => {
    expect(label('completed', { status: 'dropped', completedAt: now })).toBe('Dropped today')
    expect(label('completed', { status: 'finished', completedAt: now - 3 * DAY })).toBe('Finished 3 days ago')
  })

  test('airing says when, and whether today has passed', () => {
    const tonight = new Date(2026, 9, 10, 20, 30).getTime()
    expect(label('airing', { airsToday: true, nextAiringAt: tonight })).toMatch(/^Airs today at .*8:30|20:30/)
    expect(label('airing', { airsToday: true, nextAiringAt: tonight + 7 * DAY })).toBe('Aired today')
    expect(label('airing', { nextAiringAt: tonight + DAY })).toBe('Airs tomorrow')
    expect(label('airing')).toBe('On the air')
  })

  test('games without sessions fall back to their release', () => {
    expect(label('last-played', { media: 'game' })).toBe('Released 9 days ago')
    const activity = {
      appId: 1,
      playtimeSeconds: 1,
      lastPlayedAt: now - 2 * DAY,
      achievements: 0,
      unlocked: 0,
    }
    expect(label('last-played', { media: 'game', activity })).toBe('Played 2 days ago')
  })
})

describe('dateParts', () => {
  const parts = (
    field: DateField,
    extra?: Partial<ProgressItem>,
    format: 'relative' | 'exact' = 'relative',
  ) => dateParts(item(extra), { field, format }, now)

  test('a date is also told the other way', () => {
    const exact = parts('released', {}, 'exact')
    expect(parts('released')).toMatchObject({ verb: 'Released', when: '9 days ago', also: exact.when })
    expect(exact.also).toBe('9 days ago')
    expect(parts('released', { releasedOn: null }).also).toBeNull()
  })

  test('an episode today counts down, and then names the next one', () => {
    const tonight = new Date(2026, 9, 10, 15, 25).getTime()
    expect(parts('airing', { airsToday: true, nextAiringAt: tonight })).toMatchObject({
      also: 'in 3 h 25 min',
      today: true,
    })
    expect(parts('airing', { airsToday: true, nextAiringAt: tonight + 7 * DAY }).also).toMatch(/^Next .*17/)
    expect(parts('airing', { nextAiringAt: tonight + DAY })).toMatchObject({
      also: expect.stringMatching(/11.*(15|3):25/),
      today: false,
    })
  })

  test('only what comes out or airs today is about today', () => {
    expect(parts('released', { releasedOn: '2026-10-10' }).today).toBe(true)
    expect(parts('last-aired', { media: 'tv', airsToday: true })).toMatchObject({
      when: 'today',
      today: true,
    })
    expect(parts('completed', { status: 'finished', completedAt: now }).today).toBe(false)
  })

  test('a game that was never played says so by its field', () => {
    expect(parts('last-played', { media: 'game' }).field).toBe('released')
  })
})

test('playtime', () => {
  expect([59, 2700, 3600, 12_900, 36_000, 432_000].map(playtime)).toEqual([
    '0 min',
    '45 min',
    '1 h',
    '3.5 h',
    '10 h',
    '120 h',
  ])
  expect([2700, 12_900, 432_000].map(playtimeShort)).toEqual(['45m', '3.5h', '120h'])
  expect([60, 2700, 3600, 3960, 432_000].map(playtimeInWords)).toEqual([
    '1 minute',
    '45 minutes',
    '1 hour',
    '1.1 hours',
    '120 hours',
  ])
})
