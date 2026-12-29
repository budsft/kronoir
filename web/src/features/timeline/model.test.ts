import { describe, expect, test } from 'vitest'
import type { Settings, Status, TimelinePage, TitleCard } from '~/api/types'
import { cardCredit, groupDays, isComplete, isListed, nearestDay, shownCategory } from './model'

const timeline: Settings['timeline'] = {
  showSkipped: true,
  showDropped: true,
  steamMinimumEnabled: false,
  steamMinimum: 100,
  showKids: false,
  showAdult: false,
  showKorean: false,
  showChinese: false,
  seriesGenres: ['Drama'],
}

const card = (id: number, date: string, status: Status, extra: Partial<TitleCard> = {}): TitleCard => ({
  media: 'game',
  id,
  title: `Title ${id}`,
  originalTitle: null,
  imageUrl: null,
  sourceUrl: null,
  format: null,
  category: 'steam',
  releasedOn: date,
  seasonNumber: null,
  endedOn: null,
  airingStatus: null,
  episodes: null,
  score: null,
  votes: null,
  synopsis: null,
  genres: [],
  themes: [],
  demographics: [],
  audience: null,
  origin: null,
  credits: [],
  platforms: [],
  steam: null,
  activity: null,
  tint: null,
  status,
  ...extra,
})

const steam = (total: number) => ({ appId: 1, total, percent: 80, score: 8, label: 'Very Positive' })

const page = (items: TitleCard[]): TimelinePage => ({
  media: 'game',
  year: 2026,
  period: 10,
  startsOn: '2026-10-01',
  endsOn: '2026-11-01',
  syncedAt: 1,
  syncing: false,
  error: null,
  items,
})

describe('groupDays', () => {
  test('hidden titles still count toward completion', () => {
    const items = [card(1, '2026-10-02', 'skipped'), card(2, '2026-10-02', 'planned')]
    const [day] = groupDays(page(items), 'all', { ...timeline, showSkipped: false })
    expect(day?.items.map((item) => item.id)).toEqual([2])
    expect([day?.total, day?.settled]).toEqual([2, 1])
    expect(isComplete(day!)).toBe(false)
  })

  test('the Steam minimum only hides games that were never started', () => {
    const items = [
      card(1, '2026-10-02', 'planned', { steam: steam(20) }),
      card(2, '2026-10-02', 'watching', { steam: steam(20) }),
      card(3, '2026-10-02', 'planned'),
      card(4, '2026-10-02', 'dropped', { steam: steam(99) }),
      card(5, '2026-10-02', 'planned', { steam: steam(100) }),
    ]
    const [day] = groupDays(page(items), 'steam', { ...timeline, steamMinimumEnabled: true })
    expect(day?.items.map((item) => item.id)).toEqual([2, 3, 5])
    // What it hides can still be skipped, but the dropped one is settled.
    expect(day?.hidden.map((item) => item.id)).toEqual([1])
  })

  test('a day stays listed until everything hidden on it is settled', () => {
    const filtered = { ...timeline, steamMinimumEnabled: true }
    const listed = (status: Status) =>
      groupDays(page([card(1, '2026-10-02', status, { steam: steam(20) })]), 'all', filtered).map(isListed)
    expect(listed('planned')).toEqual([true])
    expect(listed('skipped')).toEqual([false])
  })

  test('a category narrows the days', () => {
    const items = [
      card(1, '2026-10-02', 'finished'),
      card(2, '2026-10-05', 'planned', { category: 'nintendo' }),
    ]
    const days = groupDays(page(items), 'steam', timeline)
    expect(days.map((day) => day.date)).toEqual(['2026-10-02'])
    expect(isComplete(days[0]!)).toBe(true)
  })
})

test('nearestDay glides forward, then back', () => {
  const days = groupDays(
    page([card(1, '2026-10-05', 'planned'), card(2, '2026-10-20', 'planned')]),
    'all',
    timeline,
  )
  expect(nearestDay(days, '2026-10-01')?.date).toBe('2026-10-05')
  expect(nearestDay(days, '2026-10-06')?.date).toBe('2026-10-20')
  expect(nearestDay(days, '2026-10-31')?.date).toBe('2026-10-20')
  expect(nearestDay([], '2026-10-31')).toBeUndefined()
})

test('cardCredit names the makers', () => {
  expect(cardCredit(card(1, '2026-10-02', 'planned', { credits: ['Halfmoon', 'Tidal'] }))).toBe('Halfmoon')
  const show = { media: 'tv', credits: ['Northlight'], seasonNumber: 3 } as const
  expect(cardCredit(card(1, '2026-10-02', 'planned', { ...show, credits: ['Northlight'] }))).toBe(
    'Season 3 · Northlight',
  )
  const anime = { media: 'anime', credits: [], episodes: 12 } as const
  expect(cardCredit(card(1, '2026-10-02', 'planned', { ...anime, credits: [] }))).toBe('12 episodes')
})

test('a timeline opens with the category chosen last, or the first that is offered', () => {
  const shelf = { categories: ['tv-series', 'tv-documentary'] as const, showAll: false }
  const shown = (chosen: Parameters<typeof shownCategory>[0], change = {}) =>
    shownCategory(chosen, { ...shelf, categories: [...shelf.categories], ...change })
  expect(shown('tv-documentary')).toBe('tv-documentary')
  expect(shown('tv-other')).toBe('tv-series')
  expect(shown('all')).toBe('tv-series')
  expect(shown('all', { showAll: true })).toBe('all')
  // With one category there is nothing to choose, and nothing to hide.
  expect(shown('tv-series', { categories: ['tv-series'] })).toBe('all')
})
