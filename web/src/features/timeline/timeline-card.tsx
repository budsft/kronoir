import { Show } from 'solid-js'
import type { Status, TitleCard } from '~/api/types'
import { Cover } from '~/components/cover'
import { StatusDot } from '~/components/status-dot'
import { SteamScore } from '~/components/steam-score'
import { openPeek } from '~/features/title/peek-state'
import { changeStatus } from '~/lib/library'
import { isSettled, statusColor } from '~/lib/media'
import { settings } from '~/lib/session'
import { LandingCover } from './landing-cover'
import { cardCredit } from './model'

/** One arrival: opens the title, and tracks or skips it without opening. */
export function TimelineCard(props: { item: TitleCard; eager?: boolean; highlighted?: boolean }) {
  let cover!: HTMLDivElement
  const planned = () => props.item.status === 'planned'
  return (
    <article class="group relative min-w-0" data-title={props.item.id}>
      {/* Above the button that covers the card, and only its actions can be pressed. */}
      <LandingCover
        ref={(element) => (cover = element)}
        landing={props.highlighted ? settings().layout.landing : null}
        image={props.item.imageUrl}
        class="pointer-events-none"
      >
        <Cover
          src={props.item.imageUrl}
          title={props.item.title}
          tint={props.item.tint}
          // In full colour while it is pointed out.
          dimmed={isSettled(props.item.status) && !props.highlighted}
          eager={props.eager}
        />
        <Show when={planned()}>
          <Action
            to="watching"
            label={props.item.media === 'game' ? 'Play' : 'Watch'}
            icon="icon-[lucide--play]"
            class="bottom-2"
            item={props.item}
          />
        </Show>
        <Show when={planned() || props.item.status === 'skipped'}>
          <Action
            to={planned() ? 'skipped' : 'planned'}
            label={planned() ? 'Skip' : 'Bring back'}
            icon={planned() ? 'icon-[lucide--fast-forward]' : 'icon-[lucide--undo-2]'}
            class="top-2"
            item={props.item}
          />
        </Show>
      </LandingCover>
      <div class="mt-3 flex items-start gap-2.5">
        <h3 class="min-w-0 flex-1 text-sm font-medium leading-snug">
          <button
            type="button"
            class="line-clamp-2 text-left after:absolute after:inset-0 focus-visible:outline-none"
            onClick={() => openPeek(props.item, cover)}
          >
            {props.item.title}
          </button>
        </h3>
        <StatusDot status={props.item.status} media={props.item.media} class="mr-1 mt-1.5" />
      </div>
      <Show
        when={props.item.steam?.total ? props.item.steam : null}
        fallback={
          <Show when={cardCredit(props.item)}>
            <p class="mt-0.5 truncate text-[0.8125rem] text-muted">{cardCredit(props.item)}</p>
          </Show>
        }
      >
        {(steam) => <SteamScore steam={steam()} class="mt-1" />}
      </Show>
    </article>
  )
}

/** A round button on the cover, in the colour of the status it leads to. */
function Action(props: { to: Status; label: string; icon: string; class: string; item: TitleCard }) {
  return (
    <button
      type="button"
      class={[
        'pointer-events-auto absolute right-2 z-10 flex size-9 items-center justify-center rounded-full opacity-0 shadow-float transition-[opacity,scale,filter] duration-200 ease-out hover:scale-110 hover:brightness-110 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100',
        props.to === 'planned' ? 'bg-raised text-foreground' : 'status-solid',
        props.class,
      ]}
      style={{ '--status': statusColor(props.to) }}
      aria-label={`${props.label} ${props.item.title}`}
      title={props.label}
      onClick={() => void changeStatus(props.item, props.to)}
    >
      <i class={[props.icon, 'size-4']} aria-hidden="true" />
    </button>
  )
}
