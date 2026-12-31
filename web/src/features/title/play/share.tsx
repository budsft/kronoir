import { createSignal, onSettled } from 'solid-js'
import { exactShare } from '~/features/activity/achievement'
import { shareInWords } from '~/features/activity/play-figures'

const point = new Intl.NumberFormat().formatToParts(0.5).find((part) => part.type === 'decimal')?.value ?? '.'

/**
 * How many players have an achievement, in words. They turn into the exact share
 * while the achievement is pointed at, when this is focused or tapped, or when
 * `exact` asks for it: the number counts up, and the pill fills as far.
 */
export function Share(props: { share: number; exact: boolean }) {
  let texts!: HTMLSpanElement
  const [open, setOpen] = createSignal(false)
  const words = () => shareInWords(props.share)
  const exact = () => exactShare(props.share)
  // Both lie on top of each other, so the room for them has to follow the one that is seen.
  onSettled(() => {
    const observer = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const text = target as HTMLElement
        texts.style.setProperty(`--${text.dataset.is}`, `${text.offsetWidth}px`)
      }
    })
    for (const text of texts.children) observer.observe(text)
    return () => observer.disconnect()
  })
  return (
    <button
      type="button"
      class="play-share figures"
      data-open={open() || props.exact ? '' : undefined}
      data-whole={exact().includes(point) ? undefined : ''}
      style={{
        '--share': String(props.share / 100),
        '--goal': String(Math.round(props.share * 10)),
        '--point': `'${point}'`,
      }}
      aria-label={`${words()} players ${words().startsWith('1 in') ? 'has' : 'have'} it: ${exact()}`}
      onClick={() => setOpen(!open())}
      onPointerLeave={(event) => event.pointerType === 'mouse' && setOpen(false)}
      onBlur={() => setOpen(false)}
    >
      <span class="play-share-sign" aria-hidden="true">
        <i class="icon-[lucide--users]" />
      </span>
      <span ref={(element) => (texts = element)} class="play-share-texts" aria-hidden="true">
        <span data-is="words">
          <b>{words()}</b>
          <span>players</span>
        </span>
        <span data-is="exact">
          <b>{exact()}</b>
          <span>of players</span>
        </span>
      </span>
    </button>
  )
}
