import { createFileRoute } from '@tanstack/solid-router'
import { About } from '~/features/settings/about'

export const Route = createFileRoute('/settings/about')({ component: About })
