import { createMemo, Show } from 'solid-js'
import type { SteamSummary } from '~/api/types'
import { isOverwhelming, steamColor, steamParts } from '~/lib/steam'

/** What players say about a game, below its cover: "VERY POSITIVE 36K". */
export function SteamScore(props: { steam: SteamSummary; class?: string }) {
  const parts = createMemo(() => steamParts(props.steam))
  return (
    <p class={['steam-score', props.class]} style={{ '--steam': steamColor(props.steam.score) }}>
      <Show when={parts().verdict}>
        <span class={['steam-verdict', { 'steam-shine': isOverwhelming(props.steam.score) }]}>
          {parts().verdict}
        </span>{' '}
      </Show>
      <span class="figures text-muted">
        {parts().count}
        <Show when={parts().verdict}>
          <span class="sr-only"> reviews</span>
        </Show>
      </span>
    </p>
  )
}
