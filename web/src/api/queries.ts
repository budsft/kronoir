import { infiniteQueryOptions, QueryClient, queryOptions } from '@tanstack/solid-query'
import { ApiError, get } from './client'
import type {
  AchievementPage,
  AddedPeriod,
  GameActivity,
  JourneyItem,
  Media,
  Overview,
  ProgressPage,
  Tab,
  TimelinePage,
  TimelineYear,
  TitlePage,
} from './types'

const MINUTE = 60_000

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // The server announces changes, so polling is only a safety net.
      staleTime: 5 * MINUTE,
      gcTime: 30 * MINUTE,
      retry: (failures, error) =>
        failures < 2 && error instanceof ApiError && (error.status === 0 || error.status >= 500),
    },
  },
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
