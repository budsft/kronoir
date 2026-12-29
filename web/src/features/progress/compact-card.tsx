import { createMemo, Show } from 'solid-js'
import type { ProgressItem } from '~/api/types'
import { Cover } from '~/components/cover'
import { OnAirBadge } from '~/components/on-air'
import { StatusMark } from '~/components/status-mark'
import { openPeek } from '~/features/title/peek-state'
import { settings } from '~/lib/session'
import { CardDate, cardDate, TimelineLink } from './cards'
import { createOpening } from './compact-opening'
import { playtime } from './labels'
import { followPointer, straighten } from './pointer'

/** Names from here on are set smaller, or their end would be cut off. */
const LONG_NAME = 40

/**
 * The half of a cover where faces are, with its date and name on it. Looked at,
 * the card opens around the cover until all of it is seen, or the cover follows
 * the pointer a little, as chosen in the settings.
 */
export function CompactCard(props: { item: ProgressItem }) {
  let card!: HTMLElement
  let room!: HTMLDivElement
  let body!: HTMLDivElement
  let art!: HTMLDivElement
  const date = createMemo(() => cardDate(props.item))
  const look = () => settings().layout.compact
  const opening = createOpening(() => card)
  return (
    <article
      ref={(element) => (card = element)}
      class="compact group"
      data-look={look()}
      style={{ '--tint': props.item.tint ?? 'oklch(0.6 0 0)' }}
      onPointerMove={(event) => {
        followPointer(event, room.getBoundingClientRect(), card)
        if (look() === 'open') opening.point(event)
      }}
      onPointerLeave={() => {
        straighten(card)
        opening.leave()
      }}
      onFocusIn={(event) => {
        if (look() === 'open') opening.focus(event)
      }}
      onFocusOut={() => opening.leave()}
    >
      {/* The button grows with the card, so that all of an opened card can be used. */}
      <div ref={(element) => (room = element)} class="compact-room">
        <button
          type="button"
          class="absolute inset-0 outline-none"
          aria-label={props.item.title}
          onClick={() => openPeek(props.item, art, body)}
        />
        <div ref={(element) => (body = element)} class="compact-body lit">
          <div class="compact-view">
            <div ref={(element) => (art = element)} class="compact-art">
              {/* The name is on every card already, so a missing cover need not show it. */}
              <Cover src={props.item.imageUrl} title="" tint={props.item.tint} class="rounded-none" />
            </div>
            <span class="compact-shade" aria-hidden="true" />
            <span class="card-light" aria-hidden="true" />
            <div class="compact-words">
              <div class="compact-top">
                <p class="compact-date" data-today={date().today ? '' : undefined}>
                  <CardDate date={date()} />
                </p>
                <TimelineLink
                  item={props.item}
                  class="pointer-events-auto -mr-1 -mt-5 shrink-0 bg-primary text-on-primary opacity-0 inset-ring inset-ring-white/20 shadow-float transition-[opacity,scale,filter] duration-300 hover:scale-110 hover:bg-primary hover:text-on-primary hover:brightness-110 pointed:opacity-100 pointer-coarse:bg-white/15 pointer-coarse:text-white pointer-coarse:opacity-100 pointer-coarse:shadow-none"
                />
              </div>
              <h3 class="compact-name" data-long={props.item.title.length > LONG_NAME ? '' : undefined}>
                <span>{props.item.title}</span>
              </h3>
            </div>
            <div class="compact-marks">
              <Show when={props.item.activity}>
                {(activity) => (
                  <span class="figures absolute left-2 top-2 rounded-full bg-background/85 px-2 py-0.5 text-xs font-medium backdrop-blur-sm">
                    {playtime(activity().playtimeSeconds)}
                  </span>
                )}
              </Show>
              <Show when={props.item.completedAt !== null}>
                <StatusMark
                  status={props.item.status}
                  media={props.item.media}
                  class="bottom-auto left-auto right-2 top-2"
                />
              </Show>
              <OnAirBadge item={props.item} class="right-2 top-2" />
            </div>
          </div>
        </div>
      </div>
    </article>
  )
}
