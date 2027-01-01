import { useQuery } from '@tanstack/solid-query'
import { Link, useRouterState } from '@tanstack/solid-router'
import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from 'solid-js'
import { knownTitlesQuery, searchQuery } from '~/api/queries'
import type { Media, TitleCard } from '~/api/types'
import { Cover } from '~/components/cover'
import { Async } from '~/components/shell/page'
import { CloseButton, Dialog, DialogContent } from '~/components/ui/dialog'
import { Scroll } from '~/components/ui/scroll'
import { openPeek } from '~/features/title/peek-state'
import { isMedia, mediaLabel, statusColor, statusIcon, statusLabel } from '~/lib/media'
import { periodOf, periodSlug } from '~/lib/periods'
import { visibleShelves } from '~/lib/session'
import { closeSearch, openSearch, searching } from './search-state'

/** Kept while the window is closed, so a search can be picked up again. */
const [text, setText] = createSignal('')

export function SearchWindow() {
  onSettled(() => {
    const press = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        openSearch()
      }
    }
    addEventListener('keydown', press)
    return () => removeEventListener('keydown', press)
  })
  return (
    <Dialog open={searching()} onOpenChange={(open) => !open && closeSearch()}>
      <DialogContent
        hideTitle
        title="Search"
        class="top-0 max-h-dvh w-full max-w-none translate-y-0 rounded-none border-0 max-sm:h-dvh sm:top-[8dvh] sm:max-h-[84dvh] sm:w-[calc(100vw-3rem)] sm:max-w-2xl sm:rounded-xl sm:border"
      >
        <Show when={searching()}>
          <Scroll>
            <Search />
          </Scroll>
        </Show>
      </DialogContent>
    </Dialog>
  )
}

function Search() {
  let input!: HTMLInputElement
  let results!: HTMLDivElement
  const path = useRouterState({ select: (state) => state.location.pathname.split('/')[1] ?? '' })
  const [chosen, setChosen] = createSignal<Media | null>(null)
  const media = createMemo((): Media => {
    const shelf = path()
    return chosen() ?? (isMedia(shelf) ? shelf : visibleShelves()[0]!)
  })
  // Searching waits for a short pause in typing, the provider for a longer one.
  const before = untrack(text).trim()
  const [quick, setQuick] = createSignal(before)
  const [settled, setSettled] = createSignal(before)
  createEffect(
    () => text().trim(),
    (next) => {
      const first = setTimeout(() => setQuick(next), 90)
      const second = setTimeout(() => setSettled(next), 420)
      return () => {
        clearTimeout(first)
        clearTimeout(second)
      }
    },
  )
  onSettled(() => {
    input.focus()
    input.select()
  })

  /** The arrow keys walk through the results and back to the field. */
  const walk = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const rows = [...results.querySelectorAll<HTMLElement>('[data-result]')]
    if (!rows.length) return
    event.preventDefault()
    const index = rows.indexOf(document.activeElement as HTMLElement)
    const next = event.key === 'ArrowDown' ? index + 1 : index - 1
    if (next < 0) input.focus()
    else rows[Math.min(rows.length - 1, next)]!.focus()
  }

  return (
    <div onKeyDown={walk}>
      <div class="sticky top-0 z-10 border-b bg-raised px-5 pt-4">
        <div class="flex items-center gap-3">
          <i class="icon-[lucide--search] size-5 shrink-0 text-faint" aria-hidden="true" />
          <input
            ref={(element) => (input = element)}
            type="search"
            aria-label="Search for a title"
            placeholder="Search for a title"
            autocomplete="off"
            spellcheck="false"
            maxlength={100}
            value={text()}
            onInput={(event) => setText(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              const [first] = results.querySelectorAll<HTMLElement>('[data-result]')
              if (settled() === text().trim() && first) first.click()
              else {
                setQuick(text().trim())
                setSettled(text().trim())
              }
            }}
            class="display h-12 min-w-0 flex-1 bg-transparent text-[1.75rem] outline-none placeholder:text-faint [&::-webkit-search-cancel-button]:hidden"
          />
          <CloseButton class="-mr-2" />
        </div>
        <div
          role="group"
          aria-label="Shelf"
          class="no-scrollbar -mx-1 mt-1 flex gap-0.5 overflow-x-auto pb-3"
        >
          <For each={visibleShelves()}>
            {(shelf) => (
              <button
                type="button"
                aria-pressed={media() === shelf ? 'true' : 'false'}
                class="h-8 whitespace-nowrap rounded-full px-3.5 text-sm text-muted transition-colors hover:text-foreground aria-pressed:bg-wash-strong aria-pressed:text-foreground"
                onClick={() => {
                  setChosen(shelf)
                  input.focus()
                }}
              >
                {mediaLabel[shelf]}
              </button>
            )}
          </For>
        </div>
      </div>
      <div ref={(element) => (results = element)} class="px-3 py-3">
        <Show when={quick().length >= 2} fallback={<Hint media={media()} />}>
          <Async problem="Your titles could not be searched" fallback={null}>
            <Known text={quick()} />
          </Async>
          <Show when={settled().length >= 2}>
            <Async
              problem={`${mediaLabel[media()]} could not be searched`}
              fallback={<Searching media={media()} />}
            >
              <AtProvider media={media()} text={settled()} />
            </Async>
          </Show>
        </Show>
      </div>
    </div>
  )
}

const Hint = (props: { media: Media }) => (
  <p class="px-2 py-6 text-center text-sm text-muted">
    What is on your shelves shows as you type. The rest of {mediaLabel[props.media]} follows.
  </p>
)

const Searching = (props: { media: Media }) => (
  <p role="status" class="flex items-center justify-center gap-2 py-6 text-sm text-muted">
    <i class="icon-[lucide--loader-circle] size-4 animate-spin" aria-hidden="true" />
    Searching {mediaLabel[props.media]}
  </p>
)

/** Titles that are stored already, from every shelf. */
function Known(props: { text: string }) {
  const query = useQuery(() => knownTitlesQuery(props.text))
  return (
    <Show when={query.data.items.length > 0}>
      <Results title="On your shelves" items={query.data.items} everyShelf />
    </Show>
  )
}

function AtProvider(props: { media: Media; text: string }) {
  const query = useQuery(() => searchQuery(props.media, props.text))
  return (
    <Show
      when={query.data.items.length > 0}
      fallback={
        <p class="py-6 text-center text-sm text-muted">Nothing in {mediaLabel[props.media]} has this name.</p>
      }
    >
      <Results title={`All of ${mediaLabel[props.media]}`} items={query.data.items} />
    </Show>
  )
}

function Results(props: { title: string; items: readonly TitleCard[]; everyShelf?: boolean }) {
  return (
    <section aria-label={props.title} class="pb-3">
      <h2 class="px-2 pb-1.5 pt-2 text-[0.8125rem] text-muted">{props.title}</h2>
      <ul>
        <For each={props.items} keyed={(item) => `${item.media}-${item.id}`}>
          {(item) => <Result item={item()} showShelf={props.everyShelf ?? false} />}
        </For>
      </ul>
    </section>
  )
}

const icon =
  'relative z-10 flex size-9 shrink-0 items-center justify-center rounded-full text-faint transition-colors hover:bg-wash-strong hover:text-foreground'

function Result(props: { item: TitleCard; showShelf: boolean }) {
  const facts = createMemo(() => {
    const { item } = props
    return [
      props.showShelf ? mediaLabel[item.media] : null,
      item.releasedOn?.slice(0, 4) ?? 'No date yet',
      item.credits[0] ?? item.format,
    ].filter(Boolean)
  })
  const inJourney = () => props.item.status === 'finished' || props.item.status === 'dropped'
  return (
    <li class="group relative flex items-center gap-4 rounded-md px-2 py-1.5 hover:bg-wash-strong focus-within:bg-wash-strong">
      <Cover src={props.item.imageUrl} title="" tint={props.item.tint} class="w-10 shrink-0 rounded-xs" />
      <div class="min-w-0 flex-1">
        <button
          type="button"
          data-result
          class="block max-w-full truncate text-left font-medium after:absolute after:inset-0 focus-visible:outline-none"
          onClick={() => {
            closeSearch()
            openPeek(props.item)
          }}
        >
          {props.item.title}
        </button>
        <p class="truncate text-[0.8125rem] text-muted">{facts().join(' · ')}</p>
      </div>
      <Show when={props.item.status !== 'planned'}>
        <span
          class="flex items-center gap-1.5 text-[0.8125rem] status-text"
          style={{ '--status': statusColor(props.item.status) }}
        >
          <i class={[statusIcon[props.item.status], 'size-3.5']} aria-hidden="true" />
          <span class="max-sm:sr-only">{statusLabel(props.item.status, props.item.media)}</span>
        </span>
      </Show>
      <div class="flex">
        <Show when={props.item.releasedOn}>
          {(date) => (
            <Link
              to="/$media/timeline/$year/$period"
              params={{
                media: props.item.media,
                year: date().slice(0, 4),
                period: periodSlug(props.item.media, periodOf(props.item.media, date()).period),
              }}
              search={{ date: date(), title: props.item.id }}
              class={icon}
              aria-label={`Show ${props.item.title} on the timeline`}
              title="Show on the timeline"
              onClick={closeSearch}
            >
              <i class="icon-[lucide--calendar-days] size-4" aria-hidden="true" />
            </Link>
          )}
        </Show>
        <Show when={inJourney()}>
          <Link
            to="/$media/journey"
            params={{ media: props.item.media }}
            search={{ title: props.item.id }}
            class={icon}
            aria-label={`Show ${props.item.title} in your journey`}
            title="Show in your journey"
            onClick={closeSearch}
          >
            <i class="icon-[lucide--route] size-4" aria-hidden="true" />
          </Link>
        </Show>
      </div>
    </li>
  )
}
