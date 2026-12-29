import { ApiError, errorMessage, post, put } from '~/api/client'
import { queryClient } from '~/api/queries'
import type {
  LibraryEntry,
  Media,
  ProgressPage,
  SearchResults,
  Skipped,
  Status,
  TimelinePage,
  TitlePage,
} from '~/api/types'
import { statusLabel } from './media'
import { notify, notifyError } from './notify'

/** What is needed to track a title, wherever it is shown. */
export type Trackable = {
  media: Media
  id: number
  title: string
  status: Status
  releasedOn?: string | null
  seasonNumber?: number | null
}

/** Shows a new status everywhere before the server has confirmed it. */
function showStatus(media: Media, ids: ReadonlySet<number>, status: Status) {
  const update = <T extends { id: number; status: Status }>(items: T[]) =>
    items.map((item) => (ids.has(item.id) && item.status !== status ? { ...item, status } : item))

  queryClient.setQueriesData<TimelinePage>(
    { queryKey: ['timeline', media] },
    (page) => page && { ...page, items: update(page.items) },
  )
  queryClient.setQueriesData<SearchResults>(
    { queryKey: ['search', media] },
    (results) => results && { ...results, items: update(results.items) },
  )
  for (const id of ids) {
    queryClient.setQueryData<TitlePage>(
      ['title', media, id],
      (page) => page && { ...page, card: { ...page.card, status } },
    )
  }
  // A title leaves its progress list once it no longer belongs there.
  const tabs: Record<string, Status[]> = {
    current: ['watching'],
    upcoming: ['watching'],
    stash: ['stashed'],
    completed: ['finished', 'dropped'],
  }
  for (const [tab, statuses] of Object.entries(tabs)) {
    if (statuses.includes(status)) continue
    queryClient.setQueryData<ProgressPage>(['progress', media, tab], (page) => {
      if (!page) return page
      const keep = (list: ProgressPage['main']) => ({
        ...list,
        items: list.items.filter((item) => !ids.has(item.id)),
      })
      return { airing: keep(page.airing), main: keep(page.main) }
    })
  }
}

function refetchLibrary(media: Media) {
  for (const key of ['title', 'timeline', 'timeline-year', 'progress', 'journey', 'search']) {
    void queryClient.invalidateQueries({ queryKey: [key, media] })
  }
  void queryClient.invalidateQueries({ queryKey: ['overview'] })
}

const spotOf = (item: Trackable) => ({
  releasedOn: item.releasedOn ?? null,
  seasonNumber: item.seasonNumber ?? null,
})

/** Changes a status. Resolves to whether it was saved. */
export async function changeStatus(item: Trackable, to: Status, options: { quiet?: boolean } = {}) {
  const from = item.status
  showStatus(item.media, new Set([item.id]), to)
  try {
    const entry = await put<LibraryEntry>(`/library/${item.media}/${item.id}/status`, {
      from,
      to,
      spot: spotOf(item),
    })
    queryClient.setQueryData<TitlePage>(
      ['title', item.media, item.id],
      (page) => page && { ...page, entry, card: { ...page.card, status: entry.status } },
    )
    refetchLibrary(item.media)
    if (!options.quiet) {
      // Skipping is the one change that is both frequent and lossless to undo.
      const undo =
        to === 'skipped' && from === 'planned'
          ? () => void changeStatus({ ...item, status: to }, from, { quiet: true })
          : undefined
      notify(
        to === 'planned'
          ? `${item.title} is back to not started`
          : `${item.title}: ${statusLabel(to, item.media).toLowerCase()}`,
        undo,
      )
    }
    return true
  } catch (error) {
    refetchLibrary(item.media)
    notifyError(
      error instanceof ApiError && error.code === 'status_changed'
        ? `${error.message} The page now shows the current state.`
        : errorMessage(error),
    )
    return false
  }
}

/** Skips all of these titles that have not been started. */
export async function skipAll(media: Media, items: readonly Trackable[]) {
  const open = items.filter((item) => item.status === 'planned')
  if (!open.length) return
  showStatus(media, new Set(open.map((item) => item.id)), 'skipped')
  try {
    const { ids } = await post<Skipped>(`/library/${media}/skip`, {
      items: open.map((item) => ({ id: item.id, ...spotOf(item) })),
    })
    refetchLibrary(media)
    notify(`Skipped ${ids.length} ${ids.length === 1 ? 'title' : 'titles'}`, () => {
      void bringBack(media, ids)
    })
  } catch (error) {
    refetchLibrary(media)
    notifyError(errorMessage(error))
  }
}

/** Undoes a skip of many titles. */
async function bringBack(media: Media, ids: number[]) {
  showStatus(media, new Set(ids), 'planned')
  try {
    await post(`/library/${media}/bring-back`, { ids })
  } catch (error) {
    notifyError(errorMessage(error))
  }
  refetchLibrary(media)
}
