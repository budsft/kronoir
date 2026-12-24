import { createFileRoute } from '@tanstack/solid-router'
import { RatingsSettings } from '~/features/settings/ratings'

export const Route = createFileRoute('/settings/ratings')({ component: RatingsSettings })
