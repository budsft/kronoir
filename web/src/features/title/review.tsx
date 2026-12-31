import { createSignal, Show } from 'solid-js'
import { errorMessage, put, remove } from '~/api/client'
import { queryClient } from '~/api/queries'
import type { LibraryEntry, Media, Review as ReviewData, TitlePage } from '~/api/types'
import { Button } from '~/components/ui/button'
import { Textarea } from '~/components/ui/field'
import { formatInstant } from '~/lib/dates'
import { notify, notifyError } from '~/lib/notify'
import { Stars } from './stars'

const LIMIT = 280

/** `compact` is for a dialog, where it stands among other things. */
export function Review(props: {
  media: Media
  id: number
  title: string
  review: ReviewData | null
  compact?: boolean
}) {
  const [editing, setEditing] = createSignal(false)
  return (
    <Show
      when={editing()}
      fallback={
        <Show
          when={props.review}
          fallback={
            <div
              class={['flex flex-wrap items-center gap-y-3', props.compact ? 'gap-x-4 text-sm' : 'gap-x-6']}
            >
              <p class="text-muted">You have not reviewed this yet.</p>
              <Button variant="outline" size={props.compact ? 'sm' : 'md'} onClick={() => setEditing(true)}>
                Write a review
              </Button>
            </div>
          }
        >
          {(review) => (
            <Written
              media={props.media}
              id={props.id}
              review={review()}
              compact={props.compact ?? false}
              onEdit={() => setEditing(true)}
            />
          )}
        </Show>
      }
    >
      <Editor
        media={props.media}
        id={props.id}
        title={props.title}
        review={props.review}
        compact={props.compact ?? false}
        onDone={() => setEditing(false)}
      />
    </Show>
  )
}

const refresh = (media: Media) => {
  for (const key of ['title', 'progress', 'journey']) {
    void queryClient.invalidateQueries({ queryKey: [key, media] })
  }
}

/** Large stars on a page, and small ones in a dialog. */
const starSize = (compact: boolean) => (compact ? '[--star:1.375rem]' : '')

function Written(props: {
  media: Media
  id: number
  review: ReviewData
  compact: boolean
  onEdit: () => void
}) {
  const [confirming, setConfirming] = createSignal(false)
  const discard = async () => {
    if (!confirming()) {
      setConfirming(true)
      return
    }
    try {
      await remove(`/library/${props.media}/${props.id}/review`)
      queryClient.setQueryData<TitlePage>(
        ['title', props.media, props.id],
        (page) => page && { ...page, entry: page.entry && { ...page.entry, review: null } },
      )
      refresh(props.media)
      notify('Review deleted')
    } catch (error) {
      notifyError(errorMessage(error))
    }
  }
  return (
    <div>
      <div class="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Show when={props.review.rating > 0}>
          <Stars value={props.review.rating} class={starSize(props.compact)} />
        </Show>
        <Show when={props.review.liked !== null}>
          <p class="flex items-center gap-2 text-sm">
            <i
              class={[
                props.review.liked
                  ? 'icon-[lucide--thumbs-up] text-finished'
                  : 'icon-[lucide--thumbs-down] text-dropped',
                'size-4.5',
              ]}
              aria-hidden="true"
            />
            {props.review.liked ? 'Liked it' : 'Not for me'}
          </p>
        </Show>
      </div>
      <Show when={props.review.impression}>
        <blockquote
          class={[
            'display max-w-3xl whitespace-pre-line italic leading-snug',
            props.compact ? 'mt-2.5 text-xl' : 'mt-5 text-[1.625rem]',
          ]}
        >
          {props.review.impression}
        </blockquote>
      </Show>
      <div
        class={[
          'flex flex-wrap items-center gap-4 text-muted',
          props.compact ? 'mt-2.5 text-[0.8125rem]' : 'mt-5 text-sm',
        ]}
      >
        <Show when={props.review.reviewedAt}>
          {(reviewedAt) => <span>Reviewed on {formatInstant(reviewedAt())}</span>}
        </Show>
        <Button variant="link" size="bare" onClick={() => props.onEdit()}>
          Edit
        </Button>
        <Button
          variant="link"
          size="bare"
          class={confirming() ? 'text-danger' : undefined}
          onClick={() => void discard()}
          onBlur={() => setConfirming(false)}
        >
          {confirming() ? 'Delete this review?' : 'Delete'}
        </Button>
      </div>
    </div>
  )
}

function Editor(props: {
  media: Media
  id: number
  title: string
  review: ReviewData | null
  compact: boolean
  onDone: () => void
}) {
  const [liked, setLiked] = createSignal(() => props.review?.liked ?? null)
  const [rating, setRating] = createSignal(() => props.review?.rating ?? 0)
  const [impression, setImpression] = createSignal(() => props.review?.impression ?? '')
  const [busy, setBusy] = createSignal(false)
  const empty = () => liked() === null && rating() === 0 && impression().trim() === ''
  const save = async (event: SubmitEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      const entry = await put<LibraryEntry>(`/library/${props.media}/${props.id}/review`, {
        liked: liked(),
        rating: rating(),
        impression: impression(),
      })
      queryClient.setQueryData<TitlePage>(
        ['title', props.media, props.id],
        (page) => page && { ...page, entry },
      )
      refresh(props.media)
      props.onDone()
    } catch (error) {
      notifyError(errorMessage(error))
      setBusy(false)
    }
  }
  const thumb = (value: boolean, label: string, icon: string) => (
    <button
      type="button"
      aria-pressed={liked() === value ? 'true' : 'false'}
      class={[
        'flex items-center gap-2 rounded-full border border-line-strong transition-colors hover:border-foreground/60 aria-pressed:border-transparent aria-pressed:status-solid',
        props.compact ? 'h-8 px-3 text-[0.8125rem]' : 'h-10 px-4 text-sm',
      ]}
      style={{ '--status': value ? 'var(--finished)' : 'var(--dropped)' }}
      onClick={() => setLiked(liked() === value ? null : value)}
    >
      <i class={[icon, 'size-4']} aria-hidden="true" />
      {label}
    </button>
  )
  return (
    <form onSubmit={(event) => void save(event)} class="max-w-2xl" aria-label={`Review of ${props.title}`}>
      <div class={['flex flex-wrap items-center', props.compact ? 'gap-x-6 gap-y-2.5' : 'gap-x-8 gap-y-4']}>
        <Stars value={rating()} onChange={setRating} class={starSize(props.compact)} />
        <div class="flex gap-2">
          {thumb(true, 'Liked it', 'icon-[lucide--thumbs-up]')}
          {thumb(false, 'Not for me', 'icon-[lucide--thumbs-down]')}
        </div>
      </div>
      <Textarea
        class={props.compact ? 'mt-3 rounded-md px-3.5 py-2 text-sm' : 'mt-5'}
        aria-label="Impression"
        placeholder="A few words about what stayed with you"
        rows={props.compact ? 2 : 3}
        maxlength={LIMIT}
        value={impression()}
        onInput={(event) => setImpression(event.currentTarget.value)}
      />
      <div class={['flex items-center gap-2', props.compact ? 'mt-2' : 'mt-3']}>
        <Button type="submit" size={props.compact ? 'sm' : 'md'} disabled={busy() || empty()}>
          Save review
        </Button>
        <Button
          variant="ghost"
          size={props.compact ? 'sm' : 'md'}
          disabled={busy()}
          onClick={() => props.onDone()}
        >
          Cancel
        </Button>
        <p class="figures ml-auto text-xs text-muted">
          {impression().length} of {LIMIT}
        </p>
      </div>
    </form>
  )
}
