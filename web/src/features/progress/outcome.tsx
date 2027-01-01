import { createMemo, For } from 'solid-js'
import type { ProgressItem } from '~/api/types'
import { Cover } from '~/components/cover'
import { statusLabel } from '~/lib/media'
import { burnOf, COVER, cracksOf, tearOf } from './damage'

/** Says in words what the looks of a card say. */
export function Outcome(props: { item: ProgressItem }) {
  return <span class="sr-only">{statusLabel(props.item.status, props.item.media)}</span>
}

/** A light with a hint of green along the edge of a finished title. */
export function Gleam() {
  return <i class="gleam" aria-hidden="true" />
}

/** Cracked glass, on its face and, a little fainter, deeper in it. It is 100 wide. */
export function Cracks(props: { item: ProgressItem; height: number }) {
  const cracks = createMemo(() => cracksOf(props.item.id))
  return (
    <For each={['face', 'deep']}>
      {(depth) => (
        <svg
          class="cracks"
          data-depth={depth}
          viewBox={`0 0 100 ${props.height}`}
          fill="none"
          aria-hidden="true"
        >
          <path d={cracks().rays} />
          <path class="cracks-fine" d={cracks().between} />
        </svg>
      )}
    </For>
  )
}

/** A cover that is ripped in two. It lies over the whole one. */
export function Ripped(props: { item: ProgressItem }) {
  const pieces = createMemo(() => tearOf(props.item.id))
  return (
    <div class="ripped" aria-hidden="true">
      <For each={pieces()}>
        {(piece) => (
          <span class="ripped-piece" style={{ '--turn': `${piece.turn}deg` }}>
            <i class="ripped-paper" style={{ 'clip-path': piece.paper }} />
            <span style={{ 'clip-path': piece.print }}>
              <Cover src={props.item.imageUrl} title="" tint={props.item.tint} class="rounded-none" />
            </span>
          </span>
        )}
      </For>
    </div>
  )
}

/** A hole in a cover, whose charred edge still glows. */
export function Burnt(props: { item: ProgressItem }) {
  const burn = createMemo(() => burnOf(props.item.id))
  return (
    <svg class="burnt" viewBox={`0 0 100 ${COVER}`} aria-hidden="true">
      <path class="burnt-stain" d={burn().stain} />
      <path class="burnt-char" d={burn().char} />
      <path class="burnt-hole" d={burn().hole} />
      <path class="burnt-ember" d={burn().ember} />
    </svg>
  )
}

/** The web in the corner of a box that nobody has opened for long, and who made it. */
export function Cobweb() {
  return (
    <svg class="box-web" viewBox="0 0 100 76" preserveAspectRatio="xMinYMin" aria-hidden="true">
      <path d={WEB} />
      <g class="box-spider">
        <path d="M88-30V13" />
        <path class="box-spider-legs" d="M88 16l-5-3-2 3M88 17h-6l-2 4M88 16l5-3 2 3M88 17h6l2 4" />
        <circle cx="88" cy="17.5" r="2.9" />
        <circle cx="88" cy="14.2" r="1.7" />
      </g>
    </svg>
  )
}

/** Threads that run from the corner, and others that hang between them. */
const WEB = (() => {
  const threads = [
    [3, 50],
    [21, 42],
    [41, 38],
    [60, 34],
    [78, 32],
    [88, 30],
  ].map(([degrees, length]) => {
    const angle = (degrees! * Math.PI) / 180
    return [Math.cos(angle) * length!, Math.sin(angle) * length!] as const
  })
  const at = ([x, y]: readonly [number, number], share: number) =>
    `${(x * share).toFixed(1)} ${(y * share).toFixed(1)}`
  const between = threads.slice(1).flatMap((to, index) => {
    const from = threads[index]!
    const middle = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2] as const
    return [0.24, 0.42, 0.6, 0.79, 0.95].map(
      (share) => `M${at(from, share)}Q${at(middle, share * 0.86)} ${at(to, share)}`,
    )
  })
  return [...threads.map((thread) => `M0 0L${at(thread, 1)}`), ...between].join('')
})()
