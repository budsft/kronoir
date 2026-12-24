import { createFileRoute } from '@tanstack/solid-router'
import { Appearance } from '~/features/settings/appearance'

export const Route = createFileRoute('/settings/appearance')({ component: Appearance })
