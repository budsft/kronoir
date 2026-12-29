import type { Category, Settings, ShelfSettings, TimelinePage, TitleCard } from '~/api/types'
import { isSettled } from '~/lib/media'

export type CategoryFilter = Category | 'all'

/** What a timeline can be narrowed to. A single category needs no choice. */
export function categoryTabs(shelf: Pick<ShelfSettings, 'categories' | 'showAll'>): CategoryFilter[] {
  if (shelf.categories.length < 2) return []
  return shelf.showAll ? ['all', ...shelf.categories] : shelf.categories
}

/** The category chosen last, or the first one if that is no longer offered. */
export function shownCategory(
  chosen: CategoryFilter,
  shelf: Pick<ShelfSettings, 'categories' | 'showAll'>,
): CategoryFilter {
  const tabs = categoryTabs(shelf)
  return tabs.includes(chosen) ? chosen : (tabs[0] ?? 'all')
}

export type Day = {
  date: string
  /** Titles shown with the current filters. */
  items: TitleCard[]
  /** Titles that are not started and that a filter hides. They still wait to be settled. */
  hidden: TitleCard[]
  /** Titles that count toward completion, and how many are settled. */
  total: number
  settled: number
}

export const isComplete = (day: Pick<Day, 'total' | 'settled'>) => day.total > 0 && day.settled === day.total

/** Untracked games stay visible until a known review count is too low. */
function belowSteamMinimum(item: TitleCard, timeline: Settings['timeline']) {
  return (
    timeline.steamMinimumEnabled &&
    item.category === 'steam' &&
    item.steam !== null &&
    item.steam.total < timeline.steamMinimum &&
    ['planned', 'skipped', 'dropped'].includes(item.status)
  )
}

const isVisible = (item: TitleCard, timeline: Settings['timeline']) =>
  (timeline.showSkipped || item.status !== 'skipped') &&
  (timeline.showDropped || item.status !== 'dropped') &&
  !belowSteamMinimum(item, timeline)

/**
 * Groups a period's titles by day. Hiding skipped or dropped titles changes
 * what is shown, never what counts as complete.
 */
export function groupDays(
  page: TimelinePage,
  category: CategoryFilter,
  timeline: Settings['timeline'],
): Day[] {
  const days = new Map<string, Day>()
  for (const item of page.items) {
    if (item.releasedOn === null || (category !== 'all' && item.category !== category)) continue
    let day = days.get(item.releasedOn)
    if (!day) {
      day = { date: item.releasedOn, items: [], hidden: [], total: 0, settled: 0 }
      days.set(item.releasedOn, day)
    }
    day.total += 1
    if (isSettled(item.status)) day.settled += 1
    if (isVisible(item, timeline)) day.items.push(item)
    else if (item.status === 'planned') day.hidden.push(item)
  }
  return [...days.values()]
}

/** Whether a day has something to show, or something hidden that can still be skipped. */
export const isListed = (day: Pick<Day, 'items' | 'hidden'>) => day.items.length + day.hidden.length > 0

/** The day to show for a date: that day, else the next one, else the last. */
export const nearestDay = (days: readonly Day[], date: string) =>
  days.find((day) => day.date >= date) ?? days.at(-1)

/** The categories in which every title is settled. */
export function completeCategories(page: TimelinePage): ReadonlySet<Category> {
  const open = new Set(page.items.filter((item) => !isSettled(item.status)).map((item) => item.category))
  return new Set(page.items.map((item) => item.category).filter((category) => !open.has(category)))
}

/** What identifies the makers of a title on its card. */
export function cardCredit(item: TitleCard) {
  if (item.media === 'game') return item.credits[0] ?? null
  if (item.media === 'anime') {
    const episodes = item.episodes && item.episodes > 1 ? `${item.episodes} episodes` : null
    // A series on TV is what everybody expects; anything else is worth saying.
    const format = item.format !== 'TV' && item.format !== 'Movie' ? item.format : null
    return [item.credits[0], format, episodes].filter(Boolean).join(' · ') || null
  }
  const season = item.seasonNumber && item.seasonNumber > 1 ? `Season ${item.seasonNumber}` : null
  return [season, item.credits[0]].filter(Boolean).join(' · ') || null
}
