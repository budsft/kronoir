import type { JSX } from '@solidjs/web'
import { createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import type { BoxSettings, ProgressItem } from '~/api/types'
import { BoxCard } from './box-card'
import { WallCracks } from './wall-cracks'

/** Boxes side by side, on boards that break out of the wall when shelving is on. */
export function BoxShelves(props: {
  look: BoxSettings
  items: readonly ProgressItem[]
  /** The least width of a place for one box, in rem. */
  width: string
}) {
  let shelves!: HTMLDivElement
  const [room, setRoom] = createSignal(1200)
  const columns = createMemo(() => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    // On its own a box takes less of its place than on a board.
    const least = parseFloat(props.width) * rem * (props.look.shelving ? 1 : 1.35)
    return Math.max(2, Math.floor(room() / least))
  })
  const camera = () => (props.look.shelving ? props.look.shelfVersion : 'none')
  /** Places without a box, so that the last board is as long as the others. */
  const empty = createMemo(() => {
    const rest = props.items.length % columns()
    return Array.from({ length: rest && columns() - rest }, (_, index) => props.items.length + index)
  })
  onSettled(() => {
    const measure = () => setRoom(shelves.clientWidth)
    const observer = new ResizeObserver(measure)
    observer.observe(shelves)
    measure()
    return () => observer.disconnect()
  })
  const places = () => (
    <For each={props.items} keyed={(item) => item.id}>
      {(item, index) => (
        <Place index={index()} columns={columns()} board={props.look.shelving}>
          <BoxCard item={item()} look={props.look} />
        </Place>
      )}
    </For>
  )
  return (
    <div
      ref={(element) => (shelves = element)}
      class="boxes"
      data-camera={camera()}
      data-material={props.look.shelfMaterial}
      style={{ '--columns': columns(), '--cell': `${room() / columns()}px` }}
    >
      <Show when={props.look.shelving} fallback={places()}>
        <WallCracks shelves={() => shelves} arrangement={`${camera()} ${columns()} ${props.items.length}`} />
        <div class="box-scene">
          {places()}
          <For each={empty()}>
            {(index) => (
              <Place index={index} columns={columns()} board>
                <span class="block aspect-[1/0.72] min-h-(--least-height)" />
              </Place>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}

/** One place on the shelves, with its piece of the board. */
function Place(props: { index: number; columns: number; board: boolean; children: JSX.Element }) {
  const column = () => props.index % props.columns
  const first = () => column() === 0
  const last = () => column() === props.columns - 1
  return (
    <div class="box-cell" data-first={first() ? 'true' : undefined} data-last={last() ? 'true' : undefined}>
      {props.children}
      <Show when={props.board}>
        <span class="box-board" aria-hidden="true">
          <Show when={first()}>
            <BoardEnd side="left" />
          </Show>
          <Show when={last()}>
            <BoardEnd side="right" />
          </Show>
        </span>
      </Show>
    </div>
  )
}

/** Its corners tell the wall where to break. */
const BoardEnd = (props: { side: 'left' | 'right' }) => (
  <span class={`board-end board-end-${props.side}`}>
    <span>
      <i class="left-0 top-0" />
      <i class="right-0 top-0" />
      <i class="bottom-0 right-0" />
      <i class="bottom-0 left-0" />
    </span>
  </span>
)
