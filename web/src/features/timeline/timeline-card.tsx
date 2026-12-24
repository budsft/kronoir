import { Show } from 'solid-js'
import type { TitleCard } from '~/api/types'
import { Cover } from '~/components/cover'
import { StatusMark } from '~/components/status-mark'
import { openPeek } from '~/features/title/peek-state'
import { changeStatus } from '~/lib/library'
import { isSettled } from '~/lib/media'
import { cardCredit } from './model'

const action =
  'flex size-9 items-center justify-center bg-background/90 text-foreground transition-colors hover:bg-foreground hover:text-background focus-visible:bg-foreground focus-visible:text-background'

/** One arrival: opens the title, and tracks or skips it without opening. */
export function TimelineCard(props: { item: TitleCard; eager?: boolean; highlighted?: boolean }) {
  const planned = () => props.item.status === 'planned'
  return (
    <article
      class={['group relative min-w-0', { arrival: props.highlighted ?? false }]}
      data-title={props.item.id}
    >
      <div class="relative">
        <Cover
          src={props.item.imageUrl}
          title={props.item.title}
          tint={props.item.tint}
          dimmed={isSettled(props.item.status)}
          eager={props.eager}
        />
        <StatusMark status={props.item.status} media={props.item.media} />
      </div>
      <h3 class="mt-2.5 text-sm font-medium leading-snug">
        <button
          type="button"
          class="line-clamp-2 text-left decoration-line-strong underline-offset-3 after:absolute after:inset-0 group-hover:underline focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-4 focus-visible:after:outline-foreground"
          onClick={() => openPeek(props.item)}
        >
          {props.item.title}
        </button>
      </h3>
      <Show when={cardCredit(props.item)}>
        <p class="mt-0.5 truncate text-[0.8125rem] text-muted">{cardCredit(props.item)}</p>
      </Show>
      {/* Above the button that covers the card. */}
      <div class="absolute right-0 top-0 flex flex-col opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
        <Show when={planned()}>
          <button
            type="button"
            class={action}
            aria-label={`${props.item.media === 'game' ? 'Play' : 'Watch'} ${props.item.title}`}
            title={props.item.media === 'game' ? 'Play' : 'Watch'}
            onClick={() => void changeStatus(props.item, 'watching')}
          >
            <i class="icon-[lucide--play] size-4" aria-hidden="true" />
          </button>
        </Show>
        <Show when={planned() || props.item.status === 'skipped'}>
          <button
            type="button"
            class={action}
            aria-label={`${planned() ? 'Skip' : 'Bring back'} ${props.item.title}`}
            title={planned() ? 'Skip' : 'Bring back'}
            onClick={() => void changeStatus(props.item, planned() ? 'skipped' : 'planned')}
          >
            <i
              class={[planned() ? 'icon-[lucide--fast-forward]' : 'icon-[lucide--undo-2]', 'size-4']}
              aria-hidden="true"
            />
          </button>
        </Show>
      </div>
    </article>
  )
}
