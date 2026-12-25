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

export function Review(props: { media: Media; id: number; title: string; review: ReviewData | null }) {
  const [editing, setEditing] = createSignal(false)
  return (
    <Show
      when={editing()}
      fallback={
        <Show
          when={props.review}
          fallback={
            <div class="flex flex-wrap items-center gap-x-6 gap-y-3">
              <p class="text-muted">You have not reviewed this yet.</p>
              <Button variant="outline" onClick={() => setEditing(true)}>
                Write a review
              </Button>
            </div>
          }
        >
          {(review) => (
            <Written media={props.media} id={props.id} review={review()} onEdit={() => setEditing(true)} />
          )}
        </Show>
      }
    >
      <Editor
        media={props.media}
        id={props.id}
        title={props.title}
        review={props.review}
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

function Written(props: { media: Media; id: number; review: ReviewData; onEdit: () => void }) {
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
          <Stars value={props.review.rating} />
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
        <blockquote class="display mt-5 max-w-3xl whitespace-pre-line text-[1.625rem] italic leading-snug">
          {props.review.impression}
        </blockquote>
      </Show>
      <div class="mt-5 flex flex-wrap items-center gap-4 text-sm text-muted">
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
      class="flex h-10 items-center gap-2 rounded-full border border-line-strong px-4 text-sm transition-colors hover:border-foreground/60 aria-pressed:border-transparent aria-pressed:status-solid"
      style={{ '--status': value ? 'var(--finished)' : 'var(--dropped)' }}
      onClick={() => setLiked(liked() === value ? null : value)}
    >
      <i class={[icon, 'size-4']} aria-hidden="true" />
      {label}
    </button>
  )
  return (
    <form onSubmit={(event) => void save(event)} class="max-w-2xl" aria-label={`Review of ${props.title}`}>
      <div class="flex flex-wrap items-center gap-x-8 gap-y-4">
        <Stars value={rating()} onChange={setRating} />
        <div class="flex gap-2">
          {thumb(true, 'Liked it', 'icon-[lucide--thumbs-up]')}
          {thumb(false, 'Not for me', 'icon-[lucide--thumbs-down]')}
        </div>
      </div>
      <Textarea
        class="mt-5"
        aria-label="Impression"
        placeholder="A few words about what stayed with you"
        rows={3}
        maxlength={LIMIT}
        value={impression()}
        onInput={(event) => setImpression(event.currentTarget.value)}
      />
      <p class="figures mt-1.5 text-right text-xs text-muted">
        {impression().length} of {LIMIT}
      </p>
      <div class="mt-3 flex gap-2">
        <Button type="submit" disabled={busy() || empty()}>
          Save review
        </Button>
        <Button variant="ghost" disabled={busy()} onClick={() => props.onDone()}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
