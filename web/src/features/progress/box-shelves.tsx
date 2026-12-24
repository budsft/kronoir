import { createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import type { BoxSettings, ProgressItem } from '~/api/types'
import { BoxCard } from './box-card'

/** Rows of boxes, on boards when shelving is on. */
export function BoxShelves(props: { look: BoxSettings; items: readonly ProgressItem[] }) {
  let shelves!: HTMLDivElement
  const [columns, setColumns] = createSignal(5)
  const rows = createMemo(() => {
    const size = columns()
    return Array.from({ length: Math.ceil(props.items.length / size) }, (_, row) =>
      props.items.slice(row * size, (row + 1) * size),
    )
  })
  onSettled(() => {
    const measure = () => setColumns(Math.max(2, Math.min(6, Math.floor(shelves.clientWidth / 215))))
    const observer = new ResizeObserver(measure)
    observer.observe(shelves)
    measure()
    return () => observer.disconnect()
  })
  return (
    <div
      ref={(element) => (shelves = element)}
      class="shelves"
      data-camera={props.look.shelving ? props.look.shelfVersion : 'none'}
      data-material={props.look.shelfMaterial}
      style={{ '--columns': columns() }}
    >
      <For each={rows()} keyed={(row) => row[0]!.id}>
        {(row) => (
          <div class="shelf">
            <div class="shelf-scene">
              <For each={row()} keyed={(item) => item.id}>
                {(item) => <BoxCard item={item()} look={props.look} />}
              </For>
              <Show when={props.look.shelving}>
                <span class="board" aria-hidden="true">
                  <i class="board-top" />
                  <i class="board-edge" />
                  <i class="board-end" />
                  <i class="board-shade" />
                </span>
              </Show>
            </div>
          </div>
        )}
      </For>
    </div>
  )
}
