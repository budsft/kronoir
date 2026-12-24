/** A clock face with its hand at now. */
export function Logo(props: { class?: string }) {
  return (
    <svg viewBox="0 0 32 32" class={props.class} aria-hidden="true">
      <circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" stroke-width="2.5" />
      <path d="M16 16V6.5" stroke="var(--now)" stroke-width="2.5" />
      <circle cx="16" cy="16" r="2.25" fill="currentColor" />
    </svg>
  )
}
