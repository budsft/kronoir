import { createMemo, Show } from 'solid-js'
import type { DateField, ProgressItem } from '~/api/types'
import { Cover } from '~/components/cover'
import { OnAirBadge } from '~/components/on-air'
import { StatusMark } from '~/components/status-mark'
import { openPeek } from '~/features/title/peek-state'
import { now } from '~/lib/clock'
import { statusColor, statusIcon } from '~/lib/media'
import { settings } from '~/lib/session'
import { TimelineLink } from './cards'
import { dateParts, playtime } from './labels'
import { followPointer, straighten } from './pointer'

/**
 * The whole cover. At rest its name stands in a shade on it, and the date hangs
 * at its chin. Looked at, name and shade make way for the cover, and the date
 * is told the other way.
 */
export function PosterCard(props: { item: ProgressItem }) {
  let art!: HTMLDivElement
  return (
    <article
      class="poster group"
      style={{ '--tint': props.item.tint ?? 'oklch(0.6 0 0)' }}
      onPointerMove={(event) =>
        followPointer(event, event.currentTarget.getBoundingClientRect(), event.currentTarget)
      }
      onPointerLeave={(event) => straighten(event.currentTarget)}
    >
      <button
        type="button"
        class="absolute inset-0 outline-none"
        aria-label={props.item.title}
        onClick={() => openPeek(props.item, art)}
      />
      <div class="poster-body lit">
        <div ref={(element) => (art = element)} class="poster-art">
          {/* The name is on every poster already, so a missing cover need not show it. */}
          <Cover src={props.item.imageUrl} title="" tint={props.item.tint} class="rounded-none" />
          <span class="poster-shade" aria-hidden="true" />
          <span class="poster-light" aria-hidden="true" />
          <h3 class="poster-name">
            <span>{props.item.title}</span>
          </h3>
          <div class="poster-marks">
            <Show when={props.item.activity}>
              {(activity) => (
                <span class="figures absolute left-2 top-2 rounded-full bg-background/85 px-2.5 py-1 text-xs font-medium backdrop-blur-sm">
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
            <OnAirBadge item={props.item} />
          </div>
          <TimelineLink
            item={props.item}
            class="pointer-events-auto absolute bottom-5 right-2.5 bg-primary text-on-primary opacity-0 shadow-float transition-[opacity,scale,filter] duration-300 hover:scale-110 hover:bg-primary hover:text-on-primary hover:brightness-110 pointed:opacity-100 pointer-coarse:bg-white/15 pointer-coarse:text-white pointer-coarse:opacity-100 pointer-coarse:shadow-none"
          />
        </div>
        <Chin item={props.item} />
      </div>
    </article>
  )
}

const fieldIcon: Record<Exclude<DateField, 'completed'>, string> = {
  added: 'icon-[lucide--bookmark]',
  started: 'icon-[lucide--flag]',
  released: 'icon-[lucide--calendar-days]',
  upcoming: 'icon-[lucide--calendar-days]',
  airing: 'icon-[lucide--radio]',
  ended: 'icon-[lucide--calendar-check]',
  'last-aired': 'icon-[lucide--radio]',
  'last-played': 'icon-[lucide--play]',
}

/** Longer dates leave out their verb on a small poster. The icon stands for it. */
const LONG_DATE = 15

/** The date in a pill that is tucked under the edge of the cover. */
function Chin(props: { item: ProgressItem }) {
  const date = createMemo(() =>
    dateParts(props.item, settings().shelves[props.item.media].progress.cardDates[props.item.group], now()),
  )
  const icon = () => {
    const { field } = date()
    return field === 'completed' ? statusIcon[props.item.status] : fieldIcon[field]
  }
  return (
    <p
      class="poster-chin"
      data-today={date().today ? '' : undefined}
      style={{ '--mark': date().field === 'completed' ? statusColor(props.item.status) : undefined }}
    >
      <i class={[icon(), 'size-3.5 shrink-0']} aria-hidden="true" />
      <span class="poster-date">
        <span class="poster-when">
          <Show when={date().verb}>
            <span class={{ 'poster-verb': `${date().verb} ${date().when}`.length > LONG_DATE }}>
              {date().verb}{' '}
            </span>
          </Show>
          <span>{date().when}</span>
        </span>
        <Show when={date().also}>
          <span class="poster-also">{date().also}</span>
        </Show>
      </span>
    </p>
  )
}
