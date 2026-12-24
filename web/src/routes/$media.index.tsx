import { createFileRoute, redirect } from '@tanstack/solid-router'

export const Route = createFileRoute('/$media/')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/$media/progress', params, replace: true })
  },
})
