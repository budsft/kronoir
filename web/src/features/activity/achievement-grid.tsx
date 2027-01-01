import { createMemo, createSignal, For, Show } from 'solid-js'
import type { AchievementCard } from '~/api/types'
import { AchievementIcon, achievementName, achievementText, tierOfUnlocked, unlockText } from './achievement'
import { createLingering, Share } from './rarity'

/** Pictures only. The chosen one is described in a box above them, which points at it. */
export function AchievementGrid(props: { appId: number; items: readonly AchievementCard[] }) {
  const [chosen, setChosen] = createSignal<string | null>(null)
  const [lingering, linger] = createLingering()
  const look = (key: string) => {
    setChosen(key)
    linger(true)
  }
  const index = createMemo(() =>
    Math.max(
      0,
      props.items.findIndex((item) => item.key === chosen()),
    ),
  )
  const shown = createMemo(() => props.items[index()])
  return (
    <div class="@container">
      <div class="showcase" style={{ '--index': String(index()) }}>
        <Show when={shown()}>
          {(item) => (
            <div class="showcase-box share-host" aria-live="polite" data-tier={tierOfUnlocked(item())}>
              <i class="showcase-pointer" aria-hidden="true" />
              <Show when={item().key} keyed>
                <AchievementIcon appId={props.appId} achievement={item()} />
                <div class="showcase-text">
                  <p class="achievement-label" data-locked={item().unlocked ? undefined : ''}>
                    {unlockText(item())}
                  </p>
                  <p class="showcase-name">{achievementName(item())}</p>
                  <p class="showcase-about" title={achievementText(item()) ?? undefined}>
                    {achievementText(item())}
                  </p>
                </div>
                <Show when={item().rarity !== null}>
                  <Share share={item().rarity!} exact={lingering()} />
                </Show>
              </Show>
            </div>
          )}
        </Show>
        <div class="showcase-pieces">
          <For each={props.items} keyed={(item) => item.key}>
            {(item) => (
              <button
                type="button"
                aria-label={achievementName(item())}
                aria-pressed={shown()?.key === item().key ? 'true' : 'false'}
                class="achievement-piece"
                data-tier={tierOfUnlocked(item())}
                onPointerEnter={() => look(item().key)}
                onPointerLeave={(event) => event.pointerType === 'mouse' && linger(false)}
                onFocus={() => look(item().key)}
                onBlur={() => linger(false)}
                onClick={() => look(item().key)}
              >
                <AchievementIcon appId={props.appId} achievement={item()} />
              </button>
            )}
          </For>
        </div>
      </div>
    </div>
  )
}
