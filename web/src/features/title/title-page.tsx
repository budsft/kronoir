import { useQuery } from '@tanstack/solid-query'
import { Link, useCanGoBack, useRouter } from '@tanstack/solid-router'
import { createEffect, createMemo, createSignal, For, Show, untrack } from 'solid-js'
import { errorMessage, post } from '~/api/client'
import { queryClient, titleQuery } from '~/api/queries'
import type { Media, TitlePage as TitleData } from '~/api/types'
import { Async, Page, Skeleton } from '~/components/shell/page'
import { TopRow } from '~/components/shell/top-row'
import { providerOf, ratingSources } from '~/components/rating-badge'
import { StatusActions, StatusLine } from '~/components/status-actions'
import { Tinted } from '~/components/tinted'
import { Button, buttonVariants } from '~/components/ui/button'
import { Achievements } from '~/features/activity/achievements'
import { PlayHistory } from '~/features/activity/play-history'
import { now } from '~/lib/clock'
import { formatDate, since } from '~/lib/dates'
import { mediaLabel } from '~/lib/media'
import { notifyError } from '~/lib/notify'
import { periodOf, periodSlug } from '~/lib/periods'
import { Audience } from './audience'
import { CoverPicker } from './cover-picker'
import { Facts, factsOf, Section, Tags } from './facts'
import { Links } from './links'
import { PackingCover } from './packing-cover'
import { isPlayed } from './peek-state'
import { Ratings } from './ratings'
import { Review } from './review'
import { SteamReviews } from './steam-reviews'
import { Trailers } from './trailers'

export function TitlePage(props: { media: Media; id: number }) {
  return (
    <Async problem="This title could not be loaded" fallback={<TitleSkeleton />}>
      <LoadedTitle media={props.media} id={props.id} />
    </Async>
  )
}

function LoadedTitle(props: { media: Media; id: number }) {
  const query = useQuery(() => titleQuery(props.media, props.id))
  return <Show when={query.data}>{(page) => <Body page={page()} />}</Show>
}

function BackButton() {
  const router = useRouter()
  const canGoBack = useCanGoBack()
  return (
    <Show when={canGoBack()}>
      <Button variant="ghost" size="sm" class="text-foreground" onClick={() => router.history.back()}>
        <i class="icon-[lucide--arrow-left] size-4" aria-hidden="true" />
        Back
      </Button>
    </Show>
  )
}

function Body(props: { page: TitleData }) {
  const card = () => props.page.card
  const detail = () => props.page.detail
  const facts = createMemo(() => factsOf(props.page))
  const line = createMemo(() =>
    [mediaLabel[card().media], card().releasedOn?.slice(0, 4), card().credits.slice(0, 2).join(', ')].filter(
      Boolean,
    ),
  )
  const [packing, setPacking] = createSignal(false)
  // As it was when the page was opened, or its parts would trade places when the status changes.
  const playsFirst = untrack(() => isPlayed({ status: card().status, activity: card().activity }))
  createEffect(
    () => card().title,
    (title) => {
      document.title = `${title} · Kronoir`
      return () => {
        document.title = 'Kronoir'
      }
    },
  )
  return (
    <article>
      <Tinted tint={card().tint}>
        <Page class="pb-9 pointer-coarse:pb-9">
          <TopRow
            media={card().media}
            tools={
              <Show when={card().releasedOn}>
                {(date) => (
                  <Link
                    to="/$media/timeline/$year/$period"
                    params={{
                      media: card().media,
                      year: date().slice(0, 4),
                      period: periodSlug(card().media, periodOf(card().media, date()).period),
                    }}
                    search={{ date: date(), title: card().id }}
                    class={buttonVariants({ variant: 'ghost', size: 'sm', class: 'text-foreground' })}
                  >
                    <i class="icon-[lucide--calendar-days] size-4" aria-hidden="true" />
                    {formatDate(date())}
                  </Link>
                )}
              </Show>
            }
          >
            <BackButton />
          </TopRow>
          <div class="mt-3 grid items-end gap-x-10 gap-y-6 sm:grid-cols-[12rem_1fr] lg:grid-cols-[16rem_1fr]">
            <PackingCover
              card={card()}
              packing={packing()}
              onPacked={() => setPacking(false)}
              class="w-40 sm:w-full"
            >
              <Show when={card().media === 'game'}>
                <CoverPicker game={card().id} title={card().title} />
              </Show>
            </PackingCover>
            <div class="min-w-0">
              <p class="text-sm text-muted">{line().join(' · ')}</p>
              <h1 class="display mt-2 text-[clamp(2.25rem,4.6vw,4.25rem)] leading-none [overflow-wrap:anywhere]">
                {card().title}
              </h1>
              <Show when={card().originalTitle && card().originalTitle !== card().title}>
                <p class="mt-3 text-lg text-muted">{card().originalTitle}</p>
              </Show>
              <Show when={detail()?.tagline}>
                <p class="display mt-4 text-2xl italic">{detail()?.tagline}</p>
              </Show>
              <Tags tags={[...card().genres, ...card().themes, ...card().demographics]} class="mt-4" />
              <StatusLine
                media={card().media}
                status={card().status}
                entry={props.page.entry}
                class="mt-5 font-medium"
              />
              <StatusActions
                item={card()}
                onChanged={(status) => setPacking(status === 'stashed')}
                class="mt-3"
              />
            </div>
          </div>
        </Page>
      </Tinted>
      <Page class="grid gap-x-16 gap-y-10 pt-2 lg:grid-cols-[1fr_22rem] xl:grid-cols-[1fr_25rem]">
        <div class="min-w-0 space-y-10">
          <Ratings page={props.page} />
          <Show
            when={playsFirst}
            fallback={
              <>
                <Story page={props.page} />
                <Play card={card()} />
              </>
            }
          >
            <Play card={card()} />
            <Story page={props.page} />
          </Show>
          <Section id="review" title="Your review">
            <Review
              media={card().media}
              id={card().id}
              title={card().title}
              review={props.page.entry?.review ?? null}
            />
          </Section>
          <Show when={props.page.steamExact}>
            {(exact) => (
              <Section id="steam-reviews" title="Steam reviews">
                <SteamReviews exact={exact()} />
              </Section>
            )}
          </Show>
          <Show when={detail()?.audience}>
            {(audience) => (
              <Section id="audience" title="On MyAnimeList">
                <Audience audience={audience()} />
              </Section>
            )}
          </Show>
          <Show when={detail()?.trailers.length ? detail()?.trailers : null}>
            {(trailers) => (
              <Section id="trailers" title={trailers().length > 1 ? 'Trailers' : 'Trailer'}>
                <Trailers trailers={trailers()} />
              </Section>
            )}
          </Show>
        </div>
        <aside class="min-w-0">
          <Section id="facts" title="Facts">
            <Facts facts={facts()} class="-mt-2" />
            <Links page={props.page} class="mt-5" />
            <Freshness page={props.page} />
            <Show when={detail()?.seasons.length ? detail()?.seasons : null}>
              {(seasons) => (
                <>
                  <h3 class="mt-7 text-sm font-medium">Season premieres</h3>
                  <ol class="figures mt-2 divide-y text-sm">
                    <For each={seasons()}>
                      {(season) => (
                        <li class="flex justify-between gap-4 py-2">
                          <span>Season {season.number}</span>
                          <span class="text-muted">{formatDate(season.releasedOn)}</span>
                        </li>
                      )}
                    </For>
                  </ol>
                </>
              )}
            </Show>
          </Section>
        </aside>
      </Page>
    </article>
  )
}

function Story(props: { page: TitleData }) {
  return (
    <Show when={props.page.detail?.story ?? props.page.card.synopsis}>
      {(story) => (
        <Section id="story" title="Story">
          <p class="max-w-[68ch] whitespace-pre-line text-[1.0625rem] leading-relaxed">{story()}</p>
          <Show when={props.page.detail?.background}>
            <p class="mt-5 max-w-[68ch] whitespace-pre-line text-muted">{props.page.detail?.background}</p>
          </Show>
        </Section>
      )}
    </Show>
  )
}

/** What the owner did in a game. */
function Play(props: { card: TitleData['card'] }) {
  return (
    <Show when={props.card.activity}>
      {(activity) => (
        <>
          <Section id="play-history" title="Play history">
            <PlayHistory appId={activity().appId} />
          </Section>
          <Show when={activity().achievements + activity().unlocked > 0}>
            <Section id="achievements" title="Achievements">
              <Achievements summary={activity()} />
            </Section>
          </Show>
        </>
      )}
    </Show>
  )
}

/** When the facts were read, and a way to read them again. */
function Freshness(props: { page: TitleData }) {
  const source = () => ratingSources[providerOf[props.page.card.media]].name
  const text = () => {
    if (props.page.refreshing) return `Reading from ${source()}`
    if (!props.page.detail || !props.page.detailAt)
      return `${source()} did not answer, so only the basics are here.`
    return `Updated ${since(props.page.detailAt, now())}.`
  }
  const refresh = async () => {
    const { media, id } = props.page.card
    try {
      await post(`/titles/${media}/${id}/refresh`)
    } catch (error) {
      notifyError(errorMessage(error))
    }
    await queryClient.invalidateQueries({ queryKey: ['title', media, id] })
  }
  return (
    <p class="mt-7 text-[0.8125rem] text-muted" aria-live="polite">
      {text()}{' '}
      <Show when={!props.page.refreshing}>
        <Button
          variant="link"
          size="bare"
          class="text-[0.8125rem] font-normal"
          onClick={() => void refresh()}
        >
          {props.page.detail ? 'Update now' : 'Try again'}
        </Button>
      </Show>
    </p>
  )
}

function TitleSkeleton() {
  return (
    <Page class="pt-(--top)">
      <div
        role="status"
        aria-label="Loading the title"
        class="mt-3 grid items-end gap-10 sm:grid-cols-[12rem_1fr] lg:grid-cols-[16rem_1fr]"
      >
        <Skeleton class="aspect-[2/3] w-40 sm:w-full" />
        <div>
          <Skeleton class="h-24 w-3/4" />
          <Skeleton class="mt-6 h-10 w-72" />
        </div>
      </div>
    </Page>
  )
}
