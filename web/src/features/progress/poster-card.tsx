import { createMemo, Show } from 'solid-js'
import type { DateField, ProgressItem } from '~/api/types'
import { Cover } from '~/components/cover'
import { OnAirBadge } from '~/components/on-air'
import { openPeek } from '~/features/title/peek-state'
import { statusColor, statusIcon } from '~/lib/media'
import { settings } from '~/lib/session'
import { CardDate, cardDate, PlaytimeLens, ShortPlaytime, TimelineLink } from './cards'
import { Burnt, Gleam, Outcome } from './outcome'
import { playtimeInWords, playtimeShort } from './labels'
import { followPointer, straighten } from './pointer'

/**
 * The whole cover. At rest its name stands in a shade on it, and the date hangs
 * at its chin. Looked at, name and shade make way for the cover, and the date
 * is told the other way.
 */
export function PosterCard(props: { item: ProgressItem }) {
  let body!: HTMLDivElement
  let art!: HTMLDivElement
  const look = () => settings().layout.playtime
  return (
    <article
      class="poster group"
      data-dropped={props.item.status === 'dropped' ? '' : undefined}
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
        onClick={() => openPeek(props.item, art, body)}
      />
      <div ref={(element) => (body = element)} class="poster-body lit">
        <div ref={(element) => (art = element)} class="poster-art">
          {/* The name is on every poster already, so a missing cover need not show it. */}
          <Cover src={props.item.imageUrl} title="" tint={props.item.tint} class="rounded-none" />
          <Show when={props.item.status === 'dropped'}>
            <Burnt item={props.item} />
          </Show>
          <span class="poster-shade" aria-hidden="true" />
          <span class="card-light" aria-hidden="true" />
          <div class="poster-words">
            <h3 class="poster-name">{props.item.title}</h3>
            <Show when={look() === 'name' && props.item.activity}>
              {(activity) => (
                <p class="poster-playtime mt-1.5 text-sm font-semibold">
                  <i class="icon-[lucide--clock] size-3.5 shrink-0" aria-hidden="true" />
                  <span class="sr-only">Played for </span>
                  {playtimeInWords(activity().playtimeSeconds)}
                </p>
              )}
            </Show>
          </div>
          <div class="poster-marks">
            <div class="card-corner">
              <Show when={look() === 'lens'}>
                <PlaytimeLens item={props.item} />
              </Show>
            </div>
            <OnAirBadge item={props.item} />
          </div>
          <TimelineLink
            item={props.item}
            class="pointer-events-auto absolute bottom-5 right-2.5 bg-primary text-on-primary opacity-0 shadow-float transition-[opacity,scale,filter] duration-300 hover:scale-110 hover:bg-primary hover:text-on-primary hover:brightness-110 pointed:opacity-100 pointer-coarse:bg-white/15 pointer-coarse:text-white pointer-coarse:opacity-100 pointer-coarse:shadow-none"
          />
          <Show when={props.item.completedAt !== null}>
            <Outcome item={props.item} />
            <Show when={props.item.status === 'finished'}>
              <Gleam />
            </Show>
          </Show>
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

/** From here on, play time and date fill the pill of a small poster. An icon takes the room of four letters. */
const FULL_PILL = 19

/**
 * The date in a pill that is tucked under the edge of the cover. Its icon stands
 * for a verb left out. Where the play time is beside it, the date never has its
 * verb, and needs the icon only if it is about something else than playing.
 */
function Chin(props: { item: ProgressItem }) {
  const date = createMemo(() => cardDate(props.item))
  const played = () => (settings().layout.playtime === 'pill' ? props.item.activity : null)
  const icon = () => {
    const { field } = date()
    if (played() && (field === 'last-played' || field === 'completed')) return null
    return field === 'completed' ? statusIcon[props.item.status] : fieldIcon[field]
  }
  /** Measured by the longer way to tell the date, or the pill would change when it is looked at. */
  const full = () => {
    const activity = played()
    if (!activity) return false
    const letters = Math.max(date().when.length, date().also?.length ?? 0) + (icon() ? 4 : 0)
    return playtimeShort(activity.playtimeSeconds).length + letters >= FULL_PILL
  }
  return (
    <p
      class="poster-chin"
      data-today={date().today ? '' : undefined}
      style={{ '--mark': date().field === 'completed' ? statusColor(props.item.status) : undefined }}
    >
      <Show when={played()}>
        {(activity) => (
          <span class="poster-playtime poster-chin-playtime">
            {/* It goes first where there is little room, because the unit says the same. */}
            <ShortPlaytime
              seconds={activity().playtimeSeconds}
              clock={full() ? '@max-[12.5rem]:hidden' : undefined}
            />
          </span>
        )}
      </Show>
      <Show when={icon()}>
        {(name) => <i class={[name(), 'size-[1.1em] shrink-0']} aria-hidden="true" />}
      </Show>
      <CardDate date={date()} terse={played() !== null} />
    </p>
  )
}
