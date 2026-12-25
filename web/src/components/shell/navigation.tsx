import { Link, useRouterState } from '@tanstack/solid-router'
import { createMemo, createSignal, createUniqueId, For, onSettled, Show } from 'solid-js'
import type { Media } from '~/api/types'
import { Logo } from '~/components/logo'
import { openSearch } from '~/features/search/search-state'
import { isMedia, mediaIcon, mediaLabel } from '~/lib/media'
import { visibleShelves } from '~/lib/session'
import { pointAtViews, pointed } from './views-state'

const views = [
  { name: 'progress', to: '/$media/progress', label: 'Progress' },
  { name: 'timeline', to: '/$media/timeline', label: 'Timeline' },
  { name: 'journey', to: '/$media/journey', label: 'Journey' },
] as const

const place =
  'group/place flex h-13 w-full flex-col items-center justify-center gap-1 rounded-md text-[0.6875rem] leading-none text-muted transition-colors hover:bg-wash-strong hover:text-foreground data-[status=active]:text-foreground'
const icon =
  'size-5 transition-colors group-hover/place:text-highlight group-data-[status=active]/place:text-highlight'

/** Until the ribbon has run down, a second press would land on an item by accident. */
const UNROLLING = 300

/**
 * A tab at the top edge with the logo in it. Pressing it unrolls a ribbon with
 * every place to go. On a shelf, pointing at it shows the shelf's views.
 */
export function Navigation() {
  let root!: HTMLDivElement
  let knob!: HTMLButtonElement
  let roll!: HTMLDivElement
  const id = createUniqueId()
  const path = useRouterState({ select: (state) => state.location.pathname.split('/') })
  const shelf = createMemo(() => {
    const first = path()[1] ?? ''
    return isMedia(first) ? first : null
  })
  /** Another shelf opens the way this one is being looked at. */
  const view = createMemo(() => views.find((entry) => entry.name === path()[2]) ?? views[0])

  const [open, setOpen] = createSignal(false)
  const [focused, setFocused] = createSignal(false)
  let openedAt = 0
  const toggle = (event: MouseEvent) => {
    const next = !open()
    openedAt = event.timeStamp
    setOpen(next)
    // From the keyboard the way goes on into the ribbon.
    if (next && event.detail === 0)
      requestAnimationFrame(() =>
        (roll.querySelector<HTMLElement>('[aria-current]') ?? roll.querySelector<HTMLElement>('a'))?.focus(),
      )
  }

  onSettled(() => {
    const press = (event: PointerEvent) => {
      if (open() && !root.contains(event.target as Node)) setOpen(false)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !open()) return
      setOpen(false)
      knob.focus()
    }
    document.addEventListener('pointerdown', press)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', press)
      document.removeEventListener('keydown', key)
    }
  })

  return (
    <div
      ref={(element) => (root = element)}
      class="shell"
      data-open={open() ? '' : undefined}
      data-views={open() || pointed() || focused() ? '' : undefined}
      onPointerEnter={(event) => pointAtViews(event, true)}
      onPointerLeave={(event) => pointAtViews(event, false)}
      onFocusIn={(event) => setFocused(event.target.matches(':focus-visible'))}
      onFocusOut={(event) => {
        if (!root.contains(event.relatedTarget as Node | null)) setFocused(false)
      }}
    >
      <nav aria-label="Main" class="ribbon">
        <div
          ref={(element) => (roll = element)}
          id={id}
          class="ribbon-roll"
          inert={!open()}
          onClick={(event) => {
            if (event.detail > 0 && event.timeStamp - openedAt < UNROLLING) event.preventDefault()
            else setOpen(false)
          }}
        >
          <ul class="px-1">
            <li style={{ '--i': 0 }}>
              <Link to="/" class={place} activeOptions={{ exact: true }}>
                <i class={['icon-[lucide--sun]', icon]} aria-hidden="true" />
                Today
              </Link>
            </li>
            <For each={visibleShelves()}>
              {(media, index) => (
                <li style={{ '--i': index() + 1 }}>
                  <Link
                    to={view().to}
                    params={{ media }}
                    class={place}
                    data-status={shelf() === media ? 'active' : undefined}
                    aria-current={shelf() === media ? 'page' : undefined}
                  >
                    <i class={[mediaIcon[media], icon]} aria-hidden="true" />
                    {mediaLabel[media]}
                  </Link>
                </li>
              )}
            </For>
            <li style={{ '--i': visibleShelves().length + 1 }} class="mt-1.5 border-t pt-1.5">
              <button type="button" class={place} aria-keyshortcuts="Control+K" onClick={openSearch}>
                <i class={['icon-[lucide--search]', icon]} aria-hidden="true" />
                Search
              </button>
            </li>
            <li style={{ '--i': visibleShelves().length + 2 }}>
              <Link to="/settings" class={place}>
                <i class={['icon-[lucide--sliders-horizontal]', icon]} aria-hidden="true" />
                Settings
              </Link>
            </li>
          </ul>
        </div>
        <button
          ref={(element) => (knob = element)}
          type="button"
          class="ribbon-knob"
          aria-label="Menu"
          aria-expanded={open() ? 'true' : 'false'}
          aria-controls={id}
          onClick={toggle}
        >
          <Logo />
        </button>
      </nav>
      <Show when={shelf()}>{(media) => <Views media={media()} />}</Show>
    </div>
  )
}

const option =
  'flex h-9 items-center rounded-full px-4 text-sm text-muted transition-colors hover:bg-wash-strong hover:text-foreground data-[status=active]:bg-primary data-[status=active]:text-on-primary'

/** The ways to look at a shelf, and its settings. */
function Views(props: { media: Media }) {
  const settingsLabel = () => `${mediaLabel[props.media]} settings`
  return (
    <nav aria-label={mediaLabel[props.media]} class="views">
      <For each={views}>
        {(view) => (
          <Link to={view.to} params={{ media: props.media }} class={option}>
            {view.label}
          </Link>
        )}
      </For>
      <Link
        to="/$media/settings"
        params={{ media: props.media }}
        class={`${option} px-2.5`}
        aria-label={settingsLabel()}
        title={settingsLabel()}
      >
        <i class="icon-[lucide--settings-2] size-4" aria-hidden="true" />
      </Link>
    </nav>
  )
}
