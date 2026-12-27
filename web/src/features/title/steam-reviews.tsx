import { For } from 'solid-js'
import type { SteamExact, SteamPeriod } from '~/api/types'
import { steamColor } from '~/lib/steam'

const number = new Intl.NumberFormat()

/** Exact review counts, all-time and lately. */
export function SteamReviews(props: { exact: SteamExact }) {
  const rows = (): { name: string; period: SteamPeriod }[] => [
    { name: 'All time', period: props.exact.overall },
    { name: 'Last 30 days', period: props.exact.recent },
  ]
  return (
    <dl class="divide-y">
      <For each={rows()}>
        {({ name, period }) => {
          const share = () => (period.total ? (period.positive / period.total) * 100 : 0)
          return (
            <div class="grid gap-x-8 gap-y-2 py-4 sm:grid-cols-[8rem_1fr]">
              <dt class="text-sm text-muted">{name}</dt>
              <dd>
                <p class="flex flex-wrap items-baseline justify-between gap-x-4">
                  <span class="font-medium">{period.label}</span>
                  <span class="figures text-sm text-muted">
                    {period.total
                      ? `${number.format(period.positive)} of ${number.format(period.total)} are positive`
                      : 'No reviews'}
                  </span>
                </p>
                <div class="mt-2.5 flex items-center gap-3">
                  <span class="h-1.5 flex-1 rounded-full bg-wash-strong" aria-hidden="true">
                    <span
                      class="block h-full rounded-full"
                      style={{ width: `${share()}%`, background: steamColor(period.score) }}
                    />
                  </span>
                  <span class="figures w-10 text-right text-sm">{Math.floor(share())}%</span>
                </div>
              </dd>
            </div>
          )
        }}
      </For>
    </dl>
  )
}
