import { createFileRoute } from '@tanstack/solid-router'
import { overviewQuery } from '~/api/queries'
import { TodayPage } from '~/features/today/today-page'
import { prefetch } from '~/lib/prefetch'

export const Route = createFileRoute('/')({
  loader: () => {
    prefetch(overviewQuery())
  },
  component: TodayPage,
})
