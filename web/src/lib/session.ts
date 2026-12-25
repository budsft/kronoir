import { createSignal } from 'solid-js'
import { errorMessage, get, patch as sendPatch, whenSignedOut } from '~/api/client'
import type { Bootstrap, Media, Settings } from '~/api/types'
import { allMedia } from './media'
import { mergePatch, type Patch } from './merge-patch'
import { notifyError } from './notify'

const [bootstrap, setBootstrap] = createSignal<Bootstrap | null>(null)

export { bootstrap }

/** The server puts this into the page; the dev server does not. */
export async function loadSession() {
  const inline = document.getElementById('bootstrap')?.textContent
  setBootstrap(inline ? (JSON.parse(inline) as Bootstrap) : await get<Bootstrap>('/bootstrap'))
  whenSignedOut(() => {
    if (bootstrap()?.account.state === 'signed-in') void refreshSession()
  })
}

export async function refreshSession() {
  setBootstrap(await get<Bootstrap>('/bootstrap'))
}

/** Only read this inside the signed-in app. */
export function settings(): Settings {
  const current = bootstrap()?.settings
  if (!current) throw new Error('Settings are only available when signed in.')
  return current
}

/** Shelves the owner uses, or all of them before the first one is added. */
export function visibleShelves(): readonly Media[] {
  const enabled = allMedia.filter((media) => settings().shelves[media].enabled)
  return enabled.length ? enabled : allMedia
}

const setSettings = (next: Settings) =>
  setBootstrap((current) => (current ? { ...current, settings: next } : current))

export async function reloadSettings() {
  if (bootstrap()?.account.state === 'signed-in') setSettings(await get<Settings>('/settings'))
}

/**
 * Applies a change at once and saves it. If saving fails, the server's
 * version comes back and the reason is shown.
 */
export async function changeSettings(change: Patch<Settings>): Promise<boolean> {
  setBootstrap((current) =>
    current?.settings ? { ...current, settings: mergePatch(current.settings, change) as Settings } : current,
  )
  try {
    setSettings(await sendPatch<Settings>('/settings', change))
    return true
  } catch (error) {
    notifyError(errorMessage(error))
    await reloadSettings().catch(() => undefined)
    return false
  }
}
