import { useQuery } from '@tanstack/solid-query'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { errorMessage, patch, post, remove } from '~/api/client'
import { jobRunsQuery, jobsQuery, queryClient } from '~/api/queries'
import type { JobId, JobList, JobRun, JobState, RunStatus, Schedule } from '~/api/types'
import { Async, Skeleton } from '~/components/shell/page'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/field'
import { Select } from '~/components/ui/select'
import { Toggle } from '~/components/ui/switch'
import { now } from '~/lib/clock'
import { formatInstant, formatTime, since } from '~/lib/dates'
import { notifyError } from '~/lib/notify'
import { capital, describeSchedule, duration, interval, intervals, toKind, until, weekdays } from './schedule'

export function Jobs() {
  return (
    <Async problem="The jobs could not be loaded" fallback={<Skeleton class="h-96" />}>
      <Loaded />
    </Async>
  )
}

const outcomes: Record<RunStatus, { label: string; icon: string; tone?: string }> = {
  running: { label: 'Running', icon: 'icon-[lucide--loader-circle] animate-spin' },
  succeeded: { label: 'Done', icon: 'icon-[lucide--check]' },
  partial: { label: 'Partly done', icon: 'icon-[lucide--triangle-alert]', tone: 'text-danger' },
  failed: { label: 'Failed', icon: 'icon-[lucide--x]', tone: 'text-danger' },
  cancelled: { label: 'Stopped', icon: 'icon-[lucide--square]' },
  interrupted: { label: 'Interrupted', icon: 'icon-[lucide--unplug]' },
}

async function act(work: Promise<unknown>) {
  try {
    await work
  } catch (error) {
    notifyError(errorMessage(error))
  }
  await queryClient.invalidateQueries({ queryKey: ['jobs'] })
}

/** Shown at once, so that a second change starts from the first. */
function change(job: JobId, body: { enabled?: boolean; schedule?: Schedule }) {
  queryClient.setQueryData<JobList>(
    ['jobs'],
    (list) =>
      list && { ...list, jobs: list.jobs.map((entry) => (entry.id === job ? { ...entry, ...body } : entry)) },
  )
  return act(patch(`/jobs/${job}`, body))
}

function Loaded() {
  const query = useQuery(() => jobsQuery())
  return (
    <Show when={query.data}>
      {(list) => (
        <>
          <p class="max-w-prose text-muted">
            Jobs keep Kronoir current while you are away. A page you open always goes ahead of them. Times are
            those of the server, in {list().timeZone.replaceAll('_', ' ')}.
          </p>
          <ul class="mt-8 divide-y border-y">
            <For each={list().jobs} keyed={(job) => job.id}>
              {(job) => <Job job={job()} />}
            </For>
          </ul>
        </>
      )}
    </Show>
  )
}

function Job(props: { job: JobState }) {
  const [open, setOpen] = createSignal(false)
  const job = () => props.job
  const plan = createMemo(() => {
    const { blocked, enabled, schedule, nextRunAt } = props.job
    if (blocked) return `${capital(blocked)}.`
    if (!enabled) return 'Switched off'
    const next = nextRunAt === null ? '' : `, next ${until(nextRunAt, now())}`
    return describeSchedule(schedule) + next
  })
  return (
    <li class="py-4.5">
      <div class="flex items-start justify-between gap-6">
        <div class="min-w-0">
          <h2 class="font-medium">{job().name}</h2>
          <p class="mt-0.5 text-sm text-muted">{job().description}</p>
        </div>
        <div class="flex items-center gap-3">
          <RunButton job={job()} class="max-sm:hidden" />
          <Toggle
            label={`${job().name} on schedule`}
            checked={job().enabled}
            disabled={job().blocked !== null}
            onChange={(enabled) => void change(job().id, { enabled })}
          />
        </div>
      </div>
      <div class="mt-2.5 flex flex-wrap items-start gap-x-6 gap-y-1.5 text-sm">
        <button
          type="button"
          aria-expanded={open() ? 'true' : 'false'}
          class="group inline-flex items-center gap-1 text-left hover:text-foreground"
          onClick={() => setOpen(!open())}
        >
          {plan()}
          <i
            class={[
              'icon-[lucide--chevron-down] size-4 text-faint transition-transform',
              { 'rotate-180': open() },
            ]}
            aria-hidden="true"
          />
          <span class="sr-only">Schedule and history</span>
        </button>
        <Show when={job().running ? null : job().lastRun}>
          {(run) => (
            <p class="flex items-start gap-1.5 text-muted">
              <Outcome status={run().status} />
              <span>
                {capital(since(run().finishedAt ?? run().startedAt, now()))}: {run().summary}
              </span>
            </p>
          )}
        </Show>
      </div>
      <Show when={job().running}>{(run) => <Progress run={run()} />}</Show>
      <RunButton job={job()} class="mt-3 sm:hidden" />
      <Show when={open()}>
        <div class="mt-5 grid gap-x-12 gap-y-7 lg:grid-cols-[17rem_1fr]">
          <ScheduleFields job={job()} />
          <Async problem="The history could not be loaded" fallback={<Skeleton class="h-24" />}>
            <History job={job().id} />
          </Async>
        </div>
      </Show>
    </li>
  )
}

function RunButton(props: { job: JobState; class?: string }) {
  const path = () => `/jobs/${props.job.id}/run`
  return (
    <Button
      variant="outline"
      size="sm"
      class={props.class}
      disabled={props.job.blocked !== null}
      onClick={() => void act(props.job.running ? remove(path()) : post(path()))}
    >
      {props.job.running ? 'Stop' : 'Run now'}
      <span class="sr-only">: {props.job.name}</span>
    </Button>
  )
}

function Outcome(props: { status: RunStatus }) {
  const outcome = () => outcomes[props.status]
  return (
    <>
      <i class={[outcome().icon, 'mt-0.5 size-4 shrink-0', outcome().tone]} aria-hidden="true" />
      <span class="sr-only">{outcome().label}.</span>
    </>
  )
}

function Progress(props: { run: JobRun }) {
  const share = () => (props.run.total ? (props.run.done / props.run.total) * 100 : 0)
  return (
    <div class="mt-4 max-w-xl">
      <div
        class="h-1.5 overflow-hidden rounded-full bg-wash-strong"
        role="progressbar"
        aria-label="Progress"
        aria-valuemin={0}
        aria-valuemax={props.run.total || 1}
        aria-valuenow={props.run.done}
      >
        <span
          class={[
            'block h-full rounded-full bg-highlight transition-[width] duration-300',
            { 'animate-pulse': !props.run.total },
          ]}
          style={{ width: props.run.total ? `${share()}%` : '100%' }}
        />
      </div>
      <p class="figures mt-2 text-sm text-muted">
        <Show when={props.run.total} fallback="Getting ready">
          {props.run.done} of {props.run.total}
          <Show when={props.run.failed}>, {props.run.failed} failed</Show>
        </Show>
      </p>
    </div>
  )
}

function ScheduleFields(props: { job: JobState }) {
  const schedule = () => props.job.schedule
  const save = (next: Schedule) => void change(props.job.id, { schedule: next })
  const isDefault = () => JSON.stringify(schedule()) === JSON.stringify(props.job.defaultSchedule)
  // A schedule set through the API may not be one of the usual steps.
  const steps = createMemo(() => {
    const current = schedule()
    const own = current.kind === 'interval' ? [current.minutes] : []
    return [...new Set([...intervals, ...own])].sort((a, b) => a - b)
  })
  return (
    <fieldset class="grid content-start gap-3">
      <legend class="mb-3 text-[0.8125rem] text-muted">Schedule</legend>
      <Select
        label="How often"
        value={schedule().kind}
        options={[
          { value: 'interval', label: 'Every few hours' },
          { value: 'daily', label: 'Every day' },
          { value: 'weekly', label: 'Every week' },
        ]}
        onChange={(kind) => save(toKind(schedule(), kind))}
      />
      <Show
        when={schedule().kind === 'interval' ? (schedule() as Extract<Schedule, { kind: 'interval' }>) : null}
      >
        {(current) => (
          <Select
            label="Interval"
            value={String(current().minutes)}
            options={steps().map((minutes) => ({
              value: String(minutes),
              label: `Every ${interval(minutes)}`,
            }))}
            onChange={(minutes) => save({ kind: 'interval', minutes: Number(minutes) })}
          />
        )}
      </Show>
      <Show
        when={schedule().kind === 'weekly' ? (schedule() as Extract<Schedule, { kind: 'weekly' }>) : null}
      >
        {(current) => (
          <Select
            label="Day of the week"
            value={current().day}
            options={weekdays.map((day) => ({ value: day, label: capital(day) }))}
            onChange={(day) => save({ ...current(), day })}
          />
        )}
      </Show>
      <Show when={schedule().kind !== 'interval' ? (schedule() as { at: string }) : null}>
        {(current) => (
          <Input
            type="time"
            aria-label="Time"
            class="figures h-9 text-sm"
            value={current().at}
            onChange={(event) => {
              const at = event.currentTarget.value.slice(0, 5)
              if (at) save({ ...schedule(), at } as Schedule)
            }}
          />
        )}
      </Show>
      <Show when={!isDefault()}>
        <Button
          variant="link"
          size="bare"
          class="justify-self-start text-[0.8125rem] font-normal text-muted"
          onClick={() => save(props.job.defaultSchedule)}
        >
          Back to {describeSchedule(props.job.defaultSchedule).toLowerCase()}
        </Button>
      </Show>
    </fieldset>
  )
}

function History(props: { job: JobId }) {
  const query = useQuery(() => jobRunsQuery(props.job))
  return (
    <div class="min-w-0">
      <h3 class="mb-3 text-[0.8125rem] text-muted">Last runs</h3>
      <Show when={query.data.length > 0} fallback={<p class="text-sm text-muted">It has not run yet.</p>}>
        <ol class="max-h-80 divide-y overflow-y-auto border-y text-sm">
          <For each={query.data} keyed={(run) => run.id}>
            {(run) => (
              <li class="grid grid-cols-[1rem_1fr_auto] gap-x-3 py-2.5">
                <Outcome status={run().status} />
                <div class="min-w-0">
                  <p>{run().summary}</p>
                  <For each={run().problems}>
                    {(problem) => (
                      <p class="mt-1 text-[0.8125rem] text-muted">
                        {problem.title}: {problem.message}
                      </p>
                    )}
                  </For>
                </div>
                <p class="figures text-right text-[0.8125rem] text-muted">
                  {formatInstant(run().startedAt, 'short')}, {formatTime(run().startedAt)}
                  <span class="block">
                    {duration((run().finishedAt ?? run().startedAt) - run().startedAt)}
                    {run().trigger === 'manual' ? ', by hand' : ''}
                  </span>
                </p>
              </li>
            )}
          </For>
        </ol>
      </Show>
    </div>
  )
}
