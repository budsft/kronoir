import { createFileRoute } from '@tanstack/solid-router'
import { overviewQuery, queryClient } from '~/api/queries'
import { TodayPage } from '~/features/today/today-page'

export const Route = createFileRoute('/')({
  loader: () => {
    void queryClient.prefetchQuery(overviewQuery())
  },
  component: TodayPage,
})
