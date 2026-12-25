/** A round button at the edge of the window. It waits outside until the pointer comes near. */
export const edgeButton =
  'flex size-13 items-center justify-center rounded-full border border-line-strong bg-raised text-muted shadow-float transition-[color,translate,opacity] duration-300 ease-out hover:text-highlight'

/** While the pointer is elsewhere. Focus brings it in as well, and touch always sees it. */
export const outOfSight =
  'pointer-events-none opacity-0 focus-within:pointer-events-auto focus-within:translate-none focus-within:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100'
