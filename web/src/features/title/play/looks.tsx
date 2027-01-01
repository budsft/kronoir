import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'
import type { ActivitySummary, DialogLook, SteamSummary } from '~/api/types'
import { RatingBadge } from '~/components/rating-badge'
import { SteamScore } from '~/components/steam-score'
import { Scroll } from '~/components/ui/scroll'
import { Part, totalOf } from '~/features/activity/play-parts'
import { steamColor } from '~/lib/steam'
import { OwnReview } from '../details'
import { Tags } from '../facts'
import { Actions, Line, Name, Status, tagsOf, UnderCover, type Frame, type LookProps } from '../spread-parts'
import { Case } from './case'
import { Figures, PlayDays } from './figures'

/*
 * What each look of the dialog becomes for a game in progress, and for one that
 * is completed. What the game is about is known by then. How long it was played, how much of it is unlocked
 * and when it was played last take that place, and the achievements come next.
 */

export const playFrames: Record<DialogLook, Frame> = {
  wide: {
    grid: 'grid-cols-[calc(var(--height)*2/3)_minmax(0,1fr)_17rem] grid-rows-[minmax(0,1fr)] max-[70rem]:grid-cols-[calc(var(--height)*0.4)_minmax(0,1fr)] max-[70rem]:grid-rows-[auto_minmax(0,1fr)]',
    cover: 'col-start-1 row-start-1 overflow-hidden rounded-l-xl bg-tint max-[70rem]:row-span-2',
    full: true,
  },
  column: {
    grid: 'grid-cols-[min(15rem,calc((var(--height)-12rem)*2/3))_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-x-9 pl-7',
    cover: 'mt-7',
  },
  letterhead: {
    grid: 'grid-cols-[8.25rem_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-x-7 pl-8',
    cover: 'mb-6 mt-8 self-start',
  },
  overhang: {
    grid: 'grid-cols-[min(15rem,calc((var(--height)-3rem)*2/3))_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-x-8',
    sheet: 'left-20',
    cover: 'self-center',
  },
}

export const playBodies: Record<DialogLook, (props: LookProps) => JSX.Element> = {
  wide: Wide,
  column: Column,
  letterhead: Letterhead,
  overhang: Overhang,
}

/** A game that opens like this always has one of them. */
const summaryOf = ({ page, title }: LookProps): ActivitySummary => (page.card.activity ?? title.activity)!

/** The name between the same two lines that every other title has. */
function Head(props: LookProps & { look: DialogLook; class?: string }) {
  return (
    <div class={props.class}>
      <Line page={props.page} class="truncate" />
      <Name page={props.page} look={props.look} class="mt-2 line-clamp-2" />
      <Tags tags={tagsOf(props.page)} class="mt-2 truncate" />
    </div>
  )
}

/** The achievements, or the days it was played for a game that has none. */
function Main(props: LookProps) {
  return (
    <>
      <Show
        when={totalOf(summaryOf(props)) > 0}
        fallback={
          <section aria-label="Play time by day">
            <Part problem="The play time could not be loaded.">
              <PlayDays appId={summaryOf(props).appId} />
            </Part>
          </section>
        }
      >
        <section aria-label="Achievements">
          <Part problem="The achievements could not be loaded.">
            <Case summary={summaryOf(props)} />
          </Part>
        </section>
      </Show>
      <OwnReview page={props.page} class="play-review" />
    </>
  )
}

/** What players on Steam say, in the room that is left at the bottom. */
function Steam(props: LookProps) {
  const scored = (steam: SteamSummary | null) => (steam && steam.total > 0 ? steam : null)
  return (
    <Show when={scored(props.page.card.steam)}>
      {(steam) => (
        <div class="play-steam group" style={{ '--steam': steamColor(steam().score) }}>
          <p class="flex items-center justify-end gap-2">
            <RatingBadge source="steam" class="size-6 rounded-xs text-[0.5625rem]" />
            <Show when={steam().percent !== null}>
              <span class="display figures text-[1.375rem] text-(--steam)">
                {steam().percent}
                <span class="ml-0.5 font-sans text-sm">%</span>
              </span>
            </Show>
          </p>
          <SteamScore steam={steam()} class="mt-1" />
        </div>
      )}
    </Show>
  )
}

const compact = '*:h-9 *:gap-1.5 *:px-3.5 *:text-[0.8125rem]'

/** Both at the end of the last row, where other titles have their status. */
function Aside(props: LookProps) {
  return (
    <div class="ml-auto flex items-center gap-5">
      <Steam {...props} />
      <Status page={props.page} class="h-9 border-l pl-5 text-[0.8125rem] first:border-l-0" />
    </div>
  )
}

/** The figures have the margin in which other titles have their facts. */
function Wide(props: LookProps) {
  return (
    <>
      <Scroll
        class="spread-page col-start-2 max-[70rem]:row-start-2"
        inner="play-stage px-7 pb-5 pt-6 max-[70rem]:pt-5"
      >
        <Head {...props} look="wide" />
        <Main {...props} />
        <div class="play-foot">
          <Actions {...props} class={compact} />
          <Status page={props.page} class="min-[70rem]:hidden" />
          <Steam {...props} />
        </div>
      </Scroll>
      <div class="play-margin spread-page">
        <Figures summary={summaryOf(props)} game={props.page.card.id} />
        <Status page={props.page} class="h-10 text-[0.8125rem] max-[70rem]:hidden" />
      </div>
    </>
  )
}

function Column(props: LookProps) {
  return (
    <>
      <UnderCover {...props} />
      <Scroll
        class="spread-page col-start-2 row-span-2 row-start-1"
        inner="play-stage play-inset pb-7 pr-8 pt-7"
      >
        <Head {...props} look="column" class="pr-16" />
        <Figures summary={summaryOf(props)} game={props.page.card.id} />
        <Main {...props} />
        <div class="play-foot justify-end">
          <Steam {...props} />
        </div>
      </Scroll>
    </>
  )
}

function Letterhead(props: LookProps) {
  return (
    <>
      <Scroll class="spread-page" inner="play-stage pb-6 pr-8 pt-8">
        <Head {...props} look="letterhead" class="pr-14" />
        <Figures summary={summaryOf(props)} game={props.page.card.id} />
      </Scroll>
      <Scroll class="spread-page col-span-2 -mt-4" inner="play-stage play-inset pb-7 pr-8 pt-4">
        <Main {...props} />
        <div class="play-foot">
          <Actions {...props} />
          <Aside {...props} />
        </div>
      </Scroll>
    </>
  )
}

function Overhang(props: LookProps) {
  return (
    <Scroll class="spread-page" inner="play-stage play-inset pb-6 pr-8 pt-7">
      <Head {...props} look="overhang" class="pr-16" />
      <Figures summary={summaryOf(props)} game={props.page.card.id} />
      <Main {...props} />
      <div class="play-foot">
        <Actions {...props} class={compact} />
        <Aside {...props} />
      </div>
    </Scroll>
  )
}
