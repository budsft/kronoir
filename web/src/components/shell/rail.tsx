import { Link, useRouterState } from '@tanstack/solid-router'
import { createMemo, For } from 'solid-js'
import type { Media } from '~/api/types'
import { Logo } from '~/components/logo'
import { openSearch } from '~/features/search/search-state'
import { allMedia, mediaIcon, mediaLabel } from '~/lib/media'
import { settings } from '~/lib/session'

const item =
  'group flex flex-col items-center justify-center gap-1 text-[0.6875rem] text-faint transition-colors hover:text-foreground data-[status=active]:text-foreground'
const icon = 'size-5'

/** Shelves the owner uses, or all of them before the first one is added. */
export const visibleShelves = () => {
  const enabled = allMedia.filter((media) => settings().shelves[media].enabled)
  return enabled.length ? enabled : [...allMedia]
}

/**
 * Main navigation: a slim rail on wide screens, a bar at the bottom on phones.
 */
export function Rail() {
  const path = useRouterState({ select: (state) => state.location.pathname })
  const shelf = createMemo(() => path().split('/')[1])
  const shelfLink = (media: Media) => (
    <Link
      to="/$media/progress"
      params={{ media }}
      class={item}
      data-status={shelf() === media ? 'active' : undefined}
      aria-current={shelf() === media ? 'page' : undefined}
    >
      <i class={[mediaIcon[media], icon]} aria-hidden="true" />
      {mediaLabel[media]}
    </Link>
  )
  return (
    <>
      <nav
        aria-label="Main"
        class="fixed inset-y-0 left-0 z-40 hidden w-19 flex-col items-stretch border-r bg-background py-5 md:flex"
      >
        <Link to="/" aria-label="Today" class="mx-auto mb-7 block text-foreground">
          <Logo class="size-8" />
        </Link>
        <div class="flex flex-col gap-1 *:h-14">
          <Link to="/" class={item} activeOptions={{ exact: true }}>
            <i class={['icon-[lucide--sun]', icon]} aria-hidden="true" />
            Today
          </Link>
          <For each={visibleShelves()}>{shelfLink}</For>
        </div>
        <div class="mt-auto flex flex-col gap-1 *:h-14">
          <button type="button" class={item} onClick={openSearch} aria-keyshortcuts="Control+K">
            <i class={['icon-[lucide--search]', icon]} aria-hidden="true" />
            Search
          </button>
          <Link to="/settings" class={item}>
            <i class={['icon-[lucide--sliders-horizontal]', icon]} aria-hidden="true" />
            Settings
          </Link>
        </div>
      </nav>
      <nav
        aria-label="Main"
        class="fixed inset-x-0 bottom-0 z-40 grid h-[calc(3.75rem+env(safe-area-inset-bottom))] auto-cols-fr grid-flow-col border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <Link to="/" class={item} activeOptions={{ exact: true }}>
          <i class={['icon-[lucide--sun]', icon]} aria-hidden="true" />
          Today
        </Link>
        <For each={visibleShelves()}>{shelfLink}</For>
      </nav>
    </>
  )
}

/** Search and settings for phones, whose bar only has room for the shelves. */
export function PhoneTools(props: { class?: string }) {
  const tool = 'flex size-10 items-center justify-center text-muted'
  return (
    <div class={['-mr-2.5 flex md:hidden', props.class]}>
      <button type="button" class={tool} aria-label="Search" onClick={openSearch}>
        <i class="icon-[lucide--search] size-5" aria-hidden="true" />
      </button>
      <Link to="/settings" class={tool} aria-label="Settings">
        <i class="icon-[lucide--sliders-horizontal] size-5" aria-hidden="true" />
      </Link>
    </div>
  )
}
