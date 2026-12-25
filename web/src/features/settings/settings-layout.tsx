import { Link, Outlet } from '@tanstack/solid-router'
import { For, Loading } from 'solid-js'
import { Page } from '~/components/shell/page'
import { RowTabs, rowTab } from '~/components/shell/row-tabs'
import { TopRow } from '~/components/shell/top-row'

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
  return (
    <Page>
      <TopRow>
        <h1 class="sr-only">Settings</h1>
        <RowTabs label="Settings">
          <For each={pages}>
            {(page) => (
              <Link to={page.to} class={rowTab}>
                {page.label}
              </Link>
            )}
          </For>
        </RowTabs>
      </TopRow>
      <div class="max-w-[76rem] pt-4 sm:pt-6">
        <Loading>
          <Outlet />
        </Loading>
      </div>
    </Page>
  )
}
