import { createSignal } from 'solid-js'

/** Whether the search window is open. It can be opened from anywhere. */
const [searching, setSearching] = createSignal(false)

export { searching }
export const openSearch = () => void setSearching(true)
export const closeSearch = () => void setSearching(false)
