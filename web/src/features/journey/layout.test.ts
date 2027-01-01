import { describe, expect, test } from 'vitest'
import type { JourneyItem } from '~/api/types'
import { LANES, layOut, MARGIN, monthAt, positionOf, SLOT } from './layout'

const item = (id: number, year: number, month: number, day: number): JourneyItem => ({
  media: 'anime',
  id,
  title: `Title ${id}`,
  imageUrl: null,
  tint: null,
  status: 'finished',
  occurredAt: new Date(year, month - 1, day, 12).getTime(),
  releasedOn: null,
  activity: null,
})

describe('layOut', () => {
  test('covers of one lane never overlap and stay in order', () => {
    const items = Array.from({ length: 40 }, (_, index) => item(index, 2026, 3, 1 + Math.floor(index / 3)))
    const { items: placed } = layOut([...items, item(99, 2026, 4, 1)], '2026-05-10')
    for (let lane = 0; lane < LANES; lane += 1) {
      const positions = placed.filter((entry) => entry.lane === lane).map((entry) => entry.x)
      positions
        .slice(1)
        .forEach((x, index) => expect(x - positions[index]!).toBeGreaterThanOrEqual(SLOT - 0.001))
    }
    expect(placed.map((entry) => entry.item.id)).toEqual([...items.map((entry) => entry.id), 99])
  })

  test('the first cover keeps clear of the edge', () => {
    const { items } = layOut([item(1, 2026, 12, 1)], '2026-12-24')
    expect(items[0]!.x - SLOT / 2).toBeGreaterThanOrEqual(MARGIN)
  })

  test('quiet times are short and the line reaches today', () => {
    const { months, width } = layOut([item(1, 2023, 11, 5), item(2, 2026, 2, 5)], '2026-06-20')
    expect(months[0]!.key).toBe('2023-11')
    expect(months.at(-1)!.key).toBe('2026-06')
    const of = (key: string) => months.find((month) => month.key === key)!.width
    expect(of('2023-11')).toBe(SLOT)
    expect(of('2024-06')).toBeLessThan(of('2026-05'))
    expect(of('2026-05')).toBeLessThan(SLOT)
    expect(width).toBeGreaterThan(months.at(-1)!.x)
  })

  test('dates and months find each other', () => {
    const { months } = layOut([item(1, 2026, 1, 5)], '2026-03-20')
    const position = positionOf(months, '2026-02-14')!
    expect(monthAt(months, position)!.key).toBe('2026-02')
    expect(positionOf(months, '2030-01-01')).toBeNull()
    expect(monthAt(months, -50)!.key).toBe('2026-01')
    expect(layOut([], '2026-03-20')).toEqual({ months: [], items: [], width: 0 })
  })
})
