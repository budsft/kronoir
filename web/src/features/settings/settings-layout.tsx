import { Link, Outlet, useRouterState } from '@tanstack/solid-router'
import { createEffect, For, Loading } from 'solid-js'
import { Page } from '~/components/shell/page'

const pages = [
  { to: '/settings/appearance', label: 'Appearance' },
  { to: '/settings/views', label: 'Views' },
  { to: '/settings/ratings', label: 'Ratings' },
  { to: '/settings/jobs', label: 'Jobs' },
  { to: '/settings/account', label: 'Account' },
  { to: '/settings/connections', label: 'Connections' },
  { to: '/settings/about', label: 'About' },
] as const

export function SettingsLayout() {
  let nav!: HTMLElement
  const path = useRouterState({ select: (state) => state.location.pathname })
  // On phones the pages scroll sideways, so the current one is moved into view.
  createEffect(path, () => {
    const current = nav.querySelector<HTMLElement>('[aria-current]')
    if (current) nav.scrollTo({ left: current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2 })
  })
  return (
    <Page class="pt-10 sm:pt-14">
      <h1 class="display text-[clamp(3rem,7vw,5.5rem)]">Settings</h1>
      <div class="mt-8 grid gap-x-14 gap-y-9 lg:mt-12 lg:grid-cols-[10rem_minmax(0,68rem)]">
        <nav
          ref={(element) => (nav = element)}
          aria-label="Settings"
          class="no-scrollbar relative -mx-5 flex gap-6 overflow-x-auto border-b px-5 lg:mx-0 lg:block lg:self-start lg:border-b-0 lg:px-0"
        >
          <For each={pages}>
            {(page) => (
              <Link
                to={page.to}
                class="block whitespace-nowrap py-2.5 text-[0.9375rem] text-muted transition-colors hover:text-foreground data-[status=active]:text-foreground max-lg:-mb-px max-lg:border-b max-lg:border-transparent max-lg:data-[status=active]:border-foreground lg:py-1.5"
              >
                {page.label}
              </Link>
            )}
          </For>
        </nav>
        <div class="min-w-0">
          <Loading>
            <Outlet />
          </Loading>
        </div>
      </div>
    </Page>
  )
}
