import { createRootRoute, Outlet } from '@tanstack/solid-router'
import { createEffect, Loading, Match, onSettled, Switch } from 'solid-js'
import { Toaster } from 'solid-sonner'
import { followEvents } from '~/api/live'
import { queryClient } from '~/api/queries'
import { Rail } from '~/components/shell/rail'
import { Welcome } from '~/features/account/welcome'
import { SearchWindow } from '~/features/search/search-window'
import { Peek } from '~/features/title/peek'
import { keepTime } from '~/lib/clock'
import { bootstrap } from '~/lib/session'

export const Route = createRootRoute({ component: Root })

function Root() {
  createEffect(
    () => bootstrap()?.settings?.theme ?? 'system',
    (theme) => {
      document.documentElement.dataset.theme = theme
    },
  )
  const state = () => bootstrap()?.account.state
  return (
    <>
      <Switch>
        <Match when={state() === 'signed-in'}>
          <SignedIn />
        </Match>
        <Match when={state() === 'setup' || state() === 'signed-out'}>
          <Welcome firstRun={state() === 'setup'} />
        </Match>
      </Switch>
      <Toaster
        position="bottom-center"
        offset={{ bottom: '1.5rem' }}
        mobileOffset={{ bottom: '5rem' }}
        toastOptions={{
          unstyled: true,
          classNames: {
            toast:
              'flex w-(--width) max-w-[calc(100vw-2rem)] items-center gap-4 rounded-sm bg-foreground px-4 py-3 text-sm text-background shadow-float',
            title: 'font-medium',
            actionButton:
              'ml-auto shrink-0 underline decoration-background/40 underline-offset-4 hover:decoration-background',
            icon: 'hidden',
          },
        }}
      />
    </>
  )
}

function SignedIn() {
  onSettled(() => {
    const stopEvents = followEvents(bootstrap()?.events ?? 0)
    // What is current, upcoming or on today depends on the date.
    const stopTime = keepTime(() => void queryClient.invalidateQueries())
    return () => {
      stopEvents()
      stopTime()
      queryClient.clear()
    }
  })
  return (
    <>
      <a
        href="#content"
        class="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:bg-foreground focus:px-4 focus:py-2 focus:text-background"
      >
        Skip to content
      </a>
      <Peek />
      <SearchWindow />
      <Rail />
      <main id="content" tabindex="-1" class="outline-none md:pl-19">
        <Loading>
          <Outlet />
        </Loading>
      </main>
    </>
  )
}
