import type { JSX } from '@solidjs/web'
import { Errored, Loading } from 'solid-js'
import { errorMessage } from '~/api/client'
import { Button } from '~/components/ui/button'
import { cn } from '~/lib/cn'

/** The shared horizontal measure of every page. Touch needs room for the pill at the bottom. */
export function Page(props: { class?: string; children: JSX.Element }) {
  return (
    <div class={cn('mx-auto w-full max-w-(--page) px-(--gutter) pb-16 pointer-coarse:pb-28', props.class)}>
      {props.children}
    </div>
  )
}

function Problem(props: { title: string; message: string; onRetry?: () => void }) {
  return (
    <div role="alert" class="rounded-lg border px-7 py-8">
      <h2 class="display text-2xl">{props.title}</h2>
      <p class="mt-3 max-w-prose text-muted">{props.message}</p>
      {props.onRetry && (
        <Button variant="outline" class="mt-5" onClick={() => props.onRetry?.()}>
          Try again
        </Button>
      )}
    </div>
  )
}

export function Empty(props: { title: string; message?: string; children?: JSX.Element }) {
  return (
    <div class="rounded-xl border border-dashed border-line-strong px-6 py-12 text-center">
      <h2 class="display text-2xl">{props.title}</h2>
      <p class="mx-auto mt-3 max-w-md text-muted">{props.message}</p>
      <div class="mt-6 flex justify-center gap-3">{props.children}</div>
    </div>
  )
}

/** Shows a placeholder while data loads and a retry when it cannot. */
export function Async(props: { fallback: JSX.Element; problem: string; children: JSX.Element }) {
  return (
    <Errored
      fallback={(error, reset) => (
        <Problem title={props.problem} message={errorMessage(error())} onRetry={reset} />
      )}
    >
      <Loading fallback={props.fallback}>{props.children}</Loading>
    </Errored>
  )
}

export function Skeleton(props: { class?: string }) {
  return <div class={cn('animate-pulse rounded-md bg-wash-strong', props.class)} aria-hidden="true" />
}
