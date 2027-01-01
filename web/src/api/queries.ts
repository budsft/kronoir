import { infiniteQueryOptions, QueryClient, queryOptions } from '@tanstack/solid-query'
import { ApiError, get } from './client'
import type {
  AchievementPage,
  AddedPeriod,
  ApiToken,
  CoverChoices,
  Device,
  GameActivity,
  JobId,
  JobList,
  JobRun,
  JourneyItem,
  LocaleOptions,
  Media,
  Overview,
  ProgressPage,
  SearchResults,
  Tab,
  TimelinePage,
  TimelineYear,
  TitlePage,
} from './types'

const MINUTE = 60_000

/**
 * An event says when something has been read. One can be missed, though, such
 * as while a page is still connecting, so it also asks from time to time.
 */
const STILL_READING = 3000

/** The server has asked a provider again by itself, and a missing key stays missing. */
const FINAL = ['provider_unavailable', 'not_configured']

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // The server announces changes, so polling is only a safety net.
      staleTime: 5 * MINUTE,
      gcTime: 30 * MINUTE,
      retry: (failures, error) =>
        failures < 2 &&
        error instanceof ApiError &&
        (error.status === 0 || error.status >= 500) &&
        !FINAL.includes(error.code),
      // Solid merges each answer into the one on the page. If it gets an answer
      // a second time, it only looks for changes on the outermost level, takes
      // it for what is there already, and leaves the wrong titles in place. A
      // copy is new every time.
      select: (answer) => structuredClone(answer),
    },
  },
})

/**
 * While something is read again, Solid would hold back every change on the page
 * that has to do with it until the answer is there. On a slow connection not
 * even a dialog could be closed. The query library causes that only as long as
 * the data is the same object as when the reading began, so it gets a copy. A
 * page that has no data yet still waits for it.
 */
queryClient.getQueryCache().subscribe((event) => {
  if (event.type !== 'updated' || event.action.type !== 'fetch') return
  const { query } = event
  // Afterwards, because the library is only now taking down what it starts with.
  queueMicrotask(() => {
    const { data, fetchStatus } = query.state
    if (data === undefined || fetchStatus === 'idle') return
    query.setState({ data: Array.isArray(data) ? [...(data as unknown[])] : { ...data } })
  })
})

export const overviewQuery = () =>
  queryOptions({
    queryKey: ['overview'],
    queryFn: ({ signal }) => get<Overview>('/overview', signal),
  })

export const progressQuery = (media: Media, tab: Tab) =>
  queryOptions({
    queryKey: ['progress', media, tab],
    queryFn: ({ signal }) => get<ProgressPage>(`/progress/${media}?tab=${tab}`, signal),
  })

export const journeyQuery = (media: Media) =>
  queryOptions({
    queryKey: ['journey', media],
    queryFn: ({ signal }) => get<JourneyItem[]>(`/journey/${media}`, signal),
  })

export const timelineQuery = (media: Media, year: number, period: number) =>
  queryOptions({
    queryKey: ['timeline', media, year, period],
    queryFn: ({ signal }) => get<TimelinePage>(`/timeline/${media}/${year}/${period}`, signal),
    refetchInterval: ({ state }) => state.data?.syncing === true && STILL_READING,
  })

export const timelineYearQuery = (media: Media, year: number) =>
  queryOptions({
    queryKey: ['timeline-year', media, year],
    queryFn: ({ signal }) => get<TimelineYear>(`/timeline/${media}/${year}`, signal),
  })

export const addedPeriodsQuery = (media: Media) =>
  queryOptions({
    queryKey: ['timeline-added', media],
    queryFn: ({ signal }) => get<AddedPeriod[]>(`/timeline/${media}`, signal),
  })

export const titleQuery = (media: Media, id: number) =>
  queryOptions({
    queryKey: ['title', media, id],
    queryFn: ({ signal }) => get<TitlePage>(`/titles/${media}/${id}`, signal),
    refetchInterval: ({ state }) => state.data?.refreshing === true && STILL_READING,
  })

/** The covers a game can have. */
export const coversQuery = (game: number) =>
  queryOptions({
    queryKey: ['covers', game],
    queryFn: ({ signal }) => get<CoverChoices>(`/covers/${game}`, signal),
  })

/** Titles that are stored already, by name. */
export const knownTitlesQuery = (text: string) =>
  queryOptions({
    queryKey: ['search', 'known', text],
    queryFn: ({ signal }) => get<SearchResults>(`/search?q=${encodeURIComponent(text)}`, signal),
    staleTime: 0,
  })

/** Titles at a shelf's provider, by name. */
export const searchQuery = (media: Media, text: string) =>
  queryOptions({
    queryKey: ['search', media, text],
    queryFn: ({ signal }) => get<SearchResults>(`/search/${media}?q=${encodeURIComponent(text)}`, signal),
  })

export const jobsQuery = () =>
  queryOptions({
    queryKey: ['jobs'],
    queryFn: ({ signal }) => get<JobList>('/jobs', signal),
    staleTime: 0,
  })

export const jobRunsQuery = (job: JobId) =>
  queryOptions({
    queryKey: ['jobs', job],
    queryFn: ({ signal }) => get<JobRun[]>(`/jobs/${job}/runs`, signal),
    staleTime: 0,
  })

export const devicesQuery = () =>
  queryOptions({
    queryKey: ['devices'],
    queryFn: ({ signal }) => get<Device[]>('/account/devices', signal),
    staleTime: 0,
  })

export const tokensQuery = () =>
  queryOptions({
    queryKey: ['tokens'],
    queryFn: ({ signal }) => get<ApiToken[]>('/account/tokens', signal),
    staleTime: 0,
  })

export const localesQuery = () =>
  queryOptions({
    queryKey: ['locales'],
    queryFn: ({ signal }) => get<LocaleOptions>('/locales', signal),
    staleTime: Number.POSITIVE_INFINITY,
  })

export const activityQuery = (appId: number) =>
  queryOptions({
    queryKey: ['activity', appId],
    queryFn: ({ signal }) => get<GameActivity>(`/activity/${appId}`, signal),
  })

export const achievementsQuery = (appId: number, state: 'unlocked' | 'locked') =>
  infiniteQueryOptions({
    queryKey: ['activity', appId, 'achievements', state],
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams(pageParam ? { state, cursor: pageParam } : { state })
      return get<AchievementPage>(`/activity/${appId}/achievements?${query}`, signal)
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  })
