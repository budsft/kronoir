import { Link, Outlet } from '@tanstack/solid-router'
import { For, Loading } from 'solid-js'
import type { Media } from '~/api/types'
import { openSearch } from '~/features/search/search-state'
import { cn } from '~/lib/cn'
import { mediaLabel } from '~/lib/media'
import { gutter } from './page'

const tab =
  'relative py-4 text-sm text-muted transition-colors hover:text-foreground data-[status=active]:text-foreground data-[status=active]:after:absolute data-[status=active]:after:inset-x-0 data-[status=active]:after:-bottom-px data-[status=active]:after:h-px data-[status=active]:after:bg-foreground'

/** The name of a shelf and its views, above each of them. */
export function ShelfLayout(props: { media: Media }) {
  const views = [
    { to: '/$media/progress', label: 'Progress' },
    { to: '/$media/timeline', label: 'Timeline' },
    { to: '/$media/journey', label: 'Journey' },
  ] as const
  return (
    <>
      <header class={[gutter, 'mx-auto flex max-w-[108rem] items-center']}>
        <div class="flex w-full items-center gap-4 border-b sm:gap-8">
          <p class="display py-3 text-2xl max-[23.5rem]:sr-only">{mediaLabel[props.media]}</p>
          <nav aria-label={mediaLabel[props.media]} class="flex gap-4 sm:gap-7">
            <For each={views}>
              {(view) => (
                <Link to={view.to} params={{ media: props.media }} class={tab}>
                  {view.label}
                </Link>
              )}
            </For>
          </nav>
          <button
            type="button"
            class="ml-auto inline-flex py-4 text-muted md:hidden"
            aria-label="Search"
            onClick={openSearch}
          >
            <i class="icon-[lucide--search] size-4.5" aria-hidden="true" />
          </button>
          <Link
            to="/$media/settings"
            params={{ media: props.media }}
            class={cn(tab, 'inline-flex md:ml-auto')}
            aria-label={`${mediaLabel[props.media]} settings`}
            title={`${mediaLabel[props.media]} settings`}
          >
            <i class="icon-[lucide--settings-2] size-4.5" aria-hidden="true" />
          </Link>
        </div>
      </header>
      <Loading>
        <Outlet />
      </Loading>
    </>
  )
}
