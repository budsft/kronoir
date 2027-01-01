import { createMemo, createSignal, For, onCleanup, onSettled, Show } from 'solid-js'
import type { ActivitySummary } from '~/api/types'
import { exactShare } from './achievement'
import { shareInWords, tierOf, TIERS, type Tier } from './play-figures'
import { totalOf } from './play-parts'

const tiers: { tier: keyof typeof TIERS; name: string }[] = [
  { tier: 'unique', name: 'uniQ' },
  { tier: 'elite', name: 'elite' },
  { tier: 'rare', name: 'rare' },
]

/**
 * How much is unlocked, with a colour for each kind of rare. Only those have a
 * name beside it: what most players have speaks for itself, and how many are
 * left is said by the figures above.
 */
export function Tiers(props: { summary: ActivitySummary; rarities: (number | null)[]; at?: Tier }) {
  const total = () => totalOf(props.summary)
  const left = () => total() - props.summary.unlocked
  const found = createMemo(() => props.rarities.map(tierOf))
  const countOf = (tier: Tier) => found().filter((one) => one === tier).length
  const named = createMemo(() => tiers.filter(({ tier }) => countOf(tier) > 0))
  return (
    <div class="tiers">
      <div
        class="tiers-bar"
        role="progressbar"
        aria-label="Achievements unlocked"
        aria-valuemin={0}
        aria-valuemax={total()}
        aria-valuenow={props.summary.unlocked}
      >
        <For each={named()}>
          {({ tier }) => <i data-tier={tier} style={{ 'flex-grow': String(countOf(tier)) }} />}
        </For>
        <Show when={countOf('common') > 0}>
          <i data-tier="common" style={{ 'flex-grow': String(countOf('common')) }} />
        </Show>
        <Show when={left() > 0}>
          <i style={{ 'flex-grow': String(left()) }} />
        </Show>
      </div>
      <Show when={named().length > 0}>
        <p class="tiers-key figures">
          <For each={named()}>
            {({ tier, name }) => (
              <span
                data-tier={tier}
                data-on={props.at === tier ? '' : undefined}
                title={`Fewer than ${TIERS[tier]}% of players have them`}
              >
                {countOf(tier)} {name}
              </span>
            )}
          </For>
        </p>
      </Show>
    </div>
  )
}

const point = new Intl.NumberFormat().formatToParts(0.5).find((part) => part.type === 'decimal')?.value ?? '.'

/** Whoever looks at an achievement for as long as this wants to know more about it. */
const LINGER = 1000

/** Whether the same achievement has been looked at for a while. */
export function createLingering() {
  const [lingering, setLingering] = createSignal(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  const look = (at: boolean) => {
    clearTimeout(timer)
    setLingering(false)
    if (at) timer = setTimeout(() => setLingering(true), LINGER)
  }
  onCleanup(() => clearTimeout(timer))
  return [lingering, look] as const
}

/**
 * How many players have an achievement, in words. They turn into the exact share
 * while the `share-host` around this is pointed at, when this is focused or tapped,
 * or when `exact` asks for it.
 */
export function Share(props: { share: number; exact?: boolean }) {
  const [open, setOpen] = createSignal(false)
  return (
    <Pill
      share={props.share}
      exact={open() || props.exact === true}
      onClick={() => setOpen(!open())}
      onPointerLeave={(event) => event.pointerType === 'mouse' && setOpen(false)}
      onBlur={() => setOpen(false)}
    />
  )
}

/** The exact share, for lists, where numbers compare more easily. A click puts it in words. */
export function ExactShare(props: { share: number }) {
  const [inWords, setInWords] = createSignal(false)
  return <Pill share={props.share} exact={!inWords()} onClick={() => setInWords(!inWords())} />
}

/** When it becomes exact, the number counts up and the pill fills as far. */
function Pill(props: {
  share: number
  exact: boolean
  onClick: () => void
  onPointerLeave?: (event: PointerEvent) => void
  onBlur?: () => void
}) {
  let texts!: HTMLSpanElement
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
      class="share figures"
      data-exact={props.exact ? '' : undefined}
      data-whole={exact().includes(point) ? undefined : ''}
      style={{
        '--share': String(props.share / 100),
        '--goal': String(Math.round(props.share * 10)),
        '--point': `'${point}'`,
      }}
      aria-label={`${words()} players ${words().startsWith('1 in') ? 'has' : 'have'} it: ${exact()}`}
      onClick={() => props.onClick()}
      onPointerLeave={(event) => props.onPointerLeave?.(event)}
      onBlur={() => props.onBlur?.()}
    >
      <span class="share-sign" aria-hidden="true">
        <i class="icon-[lucide--users]" />
      </span>
      <span ref={(element) => (texts = element)} class="share-texts" aria-hidden="true">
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
