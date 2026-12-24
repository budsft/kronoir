import { describe, expect, test } from 'vitest'
import type { DateField, ProgressItem } from '~/api/types'
import { DAY } from '~/lib/dates'
import { playtime, progressLabel } from './labels'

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
    expect(label('released', { releasedOn: null })).toBe('No release date yet')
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

test('playtime', () => {
  expect([59, 2700, 3600, 12_900, 36_000, 432_000].map(playtime)).toEqual([
    '0 min',
    '45 min',
    '1 h',
    '3.5 h',
    '10 h',
    '120 h',
  ])
})
