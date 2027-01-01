import { useQuery } from '@tanstack/solid-query'
import { createMemo, createSignal, Errored, For, Loading, Show } from 'solid-js'
import { errorMessage, put, request } from '~/api/client'
import { coversQuery, queryClient, titleQuery } from '~/api/queries'
import type { Cover as CoverData } from '~/api/types'
import { Cover } from '~/components/cover'
import { Async, Skeleton } from '~/components/shell/page'
import { Button } from '~/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover'
import { Scroll } from '~/components/ui/scroll'
import { createMediaQuery } from '~/lib/media-query'
import { notifyError } from '~/lib/notify'
import { changeCover } from './peek-state'

type Props = {
  game: number
  title: string
  /** Opens below the cover, where there is no room beside it. */
  below?: boolean
}

/**
 * A button on the cover of a game, to choose another one. It comes when the
 * pointer is on the cover, and only for a game that has others.
 */
export function CoverPicker(props: Props) {
  // Without it the cover is still there, and the page beside it says what is wrong.
  return (
    <Errored fallback={null}>
      <Loading fallback={null}>
        <Trigger {...props} />
      </Loading>
    </Errored>
  )
}

function Trigger(props: Props) {
  const query = useQuery(() => titleQuery('game', props.game))
  const roomy = createMediaQuery('(min-width: 40rem)')
  /** So that the cover, which shows what is chosen, stays in sight. */
  const beside = () => roomy() && !props.below
  return (
    <Show when={query.data.coverChoices}>
      <Popover>
        <PopoverTrigger
          render={(part) => (
            <button
              {...part}
              type="button"
              aria-label="Change the cover"
              title="Change the cover"
              class="absolute bottom-3 right-3 z-10 flex size-9 items-center justify-center rounded-full border border-line-strong bg-raised/85 text-foreground opacity-0 shadow-float backdrop-blur-sm transition-[color,opacity] duration-200 hover:text-highlight focus-visible:opacity-100 group-hover/cover:opacity-100 data-open:opacity-100 pointer-coarse:opacity-100"
            >
              <i class="icon-[lucide--image] size-4" aria-hidden="true" />
            </button>
          )}
        />
        <PopoverContent
          side={beside() ? 'right' : 'bottom'}
          sideOffset={beside() ? 20 : 6}
          class="w-[25rem] max-w-[calc(100vw-2rem)] overflow-hidden"
          aria-label={`Covers of ${props.title}`}
        >
          <Async problem="The covers could not be loaded" fallback={<Waiting />}>
            <Choices {...props} />
          </Async>
        </PopoverContent>
      </Popover>
    </Show>
  )
}

const grid = 'grid grid-cols-4 gap-2.5 max-sm:grid-cols-3'

function Waiting() {
  return (
    <div class={[grid, 'p-4']} role="status" aria-label="Loading the covers">
      <For each={Array.from({ length: 8 })}>{() => <Skeleton class="aspect-[2/3]" />}</For>
    </div>
  )
}

/** IGDB's own cover has no number. */
type Choice = { id: number | null; image: string | null; label: string }

function Choices(props: Props) {
  const query = useQuery(() => coversQuery(props.game))
  /** What is being changed to. */
  const [waiting, setWaiting] = createSignal<number | null | 'best'>()
  const choices = createMemo((): Choice[] => [
    { id: null, image: query.data.original, label: 'IGDB’s cover' },
    ...query.data.pictures.map(({ id, thumb, author }) => ({
      id,
      image: thumb,
      label: author ? `Cover by ${author}` : 'Cover',
    })),
  ])
  const change = async (to: number | null | 'best') => {
    if (waiting() !== undefined) return
    const { game } = props
    const path = `/covers/${game}`
    setWaiting(to)
    try {
      changeCover(
        game,
        await (to === 'best' ? request<CoverData>('DELETE', path) : put<CoverData>(path, { picture: to })),
      )
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['covers', game] }),
        queryClient.invalidateQueries({ queryKey: ['title', 'game', game] }),
      ])
    } catch (error) {
      notifyError(errorMessage(error))
    }
    setWaiting(undefined)
  }
  return (
    <>
      <div class="flex h-12 items-center justify-between gap-4 border-b px-4 text-[0.8125rem] text-muted">
        <p>{query.data.pictures.length > 0 ? 'From SteamGridDB' : 'SteamGridDB has none for this game.'}</p>
        <Show when={query.data.chosen}>
          <Button
            variant="link"
            size="bare"
            class="text-[0.8125rem] font-normal"
            onClick={() => void change('best')}
          >
            Use the best one
          </Button>
        </Show>
      </div>
      <Scroll class="max-h-[min(25rem,55dvh)]" inner={`${grid} p-4`} bar="mt-3 mb-(--radius-lg)">
        <For each={choices()} keyed={(choice) => choice.id}>
          {(choice) => (
            <button
              type="button"
              aria-label={choice().label}
              title={choice().label}
              aria-pressed={choice().id === query.data.current ? 'true' : 'false'}
              aria-busy={waiting() === choice().id ? 'true' : undefined}
              class="relative rounded-sm outline-2 outline-offset-2 outline-transparent transition-[outline-color,opacity] duration-150 hover:outline-line-strong focus-visible:outline-highlight aria-pressed:outline-highlight aria-busy:animate-pulse"
              onClick={() => choice().id !== query.data.current && void change(choice().id)}
            >
              <Cover src={choice().image} title="" class="rounded-sm" />
              <Show when={choice().id === null}>
                <span class="absolute inset-x-0 bottom-0 rounded-b-sm bg-raised/85 py-0.5 text-center text-[0.6875rem]">
                  IGDB
                </span>
              </Show>
            </button>
          )}
        </For>
      </Scroll>
    </>
  )
}
