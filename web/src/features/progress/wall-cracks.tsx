import { createEffect, createSignal, createUniqueId, For, onSettled } from 'solid-js'
import { holeAround, type Hole } from './wall'

const stone = (light: number) =>
  `color-mix(in srgb, var(--stone-light) ${Math.round(light * 100)}%, var(--stone-dark))`

/**
 * The wall that the boards break out of. It is drawn flat behind the shelves,
 * around the places where the ends of the boards end up on the screen.
 */
export function WallCracks(props: {
  shelves: () => HTMLElement
  /** Anything that moves the ends of the boards. */
  arrangement: string
}) {
  const grain = createUniqueId()
  const [holes, setHoles] = createSignal<Hole[]>([])
  const [size, setSize] = createSignal({ width: 1, height: 1, left: 0 })
  let frame = 0
  const measure = () => {
    const shelves = props.shelves()
    const box = shelves.getBoundingClientRect()
    setSize({ width: document.documentElement.clientWidth, height: box.height, left: -box.left })
    const ends = [...shelves.querySelectorAll('.board-end > span')]
    setHoles(
      ends.map((end, index) => {
        const corners = [...end.children].map((corner) => {
          const { x, y } = corner.getBoundingClientRect()
          return { x, y: y - box.y }
        })
        return holeAround(corners, index * 97)
      }),
    )
  }
  const schedule = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(measure)
  }
  createEffect(() => props.arrangement, schedule)
  onSettled(() => {
    const observer = new ResizeObserver(schedule)
    observer.observe(props.shelves())
    addEventListener('resize', schedule)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      removeEventListener('resize', schedule)
    }
  })
  return (
    <svg
      class="wall-cracks"
      style={{ left: `${size().left}px`, width: `${size().width}px` }}
      viewBox={`0 0 ${size().width} ${size().height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <filter id={grain} x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency=".65" numOctaves="3" seed="14" result="grain" />
        <feColorMatrix in="grain" type="saturate" values="0" />
        <feComposite in2="SourceGraphic" operator="arithmetic" k1="0" k2=".16" k3=".84" k4="0" />
        <feComposite in2="SourceAlpha" operator="in" />
      </filter>
      <For each={holes()}>
        {(hole) => (
          <g>
            <path class="wall-dust" fill-rule="evenodd" d={hole.dust} />
            <path class="wall-hole" fill-rule="evenodd" d={hole.opening} />
            <g filter={`url(#${grain})`}>
              <For each={hole.stones}>
                {(piece) => <path class="wall-stone" d={piece.path} fill={stone(piece.light)} />}
              </For>
              <For each={hole.chips}>
                {(piece) => <path class="wall-chip" d={piece.path} fill={stone(piece.light)} />}
              </For>
            </g>
            <path class="wall-contact" d={hole.contact} />
            <path class="wall-crack-light" d={hole.cracks} />
            <path class="wall-crack" d={hole.cracks} />
            <path class="wall-crack-fine" d={hole.fineCracks} />
          </g>
        )}
      </For>
    </svg>
  )
}
