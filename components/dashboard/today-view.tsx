'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { format } from 'date-fns'
import { AlertCircle, ChevronDown, ChevronRight, Circle, CheckCircle2, XCircle, MessageSquare, Database as DbIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { TaskDetailPanel } from './task-detail-panel'
import { InlineDueDateCell, InlineSelectCell, InlineCommentCell } from './inline-cells'
import { TodoQuickAdd, TodoRow, SnoozeMenu, friendlyDue } from './todo-items'
import { SortableList } from './sortable-list'
import { useTasks, type TaskWithLastComment } from './tasks-provider'
import { byDueThenCreated, byManualOrder, computeReorder, completedToday, dueBucket, isDueTodayOrOverdue, isOverdue, isTodo, type DueBucket } from '@/lib/todo-utils'
import { cn } from '@/lib/utils'
import type { TaskStatus } from '@/lib/database.types'

const BUCKET_LABELS: Record<DueBucket, string> = {
  overdue: 'Overdue',
  today: 'Today',
  upcoming: 'Upcoming',
  none: 'No date',
}

const statusLabels: Record<TaskStatus, string> = {
  not_started: 'Not Started',
  in_progress: 'In Progress',
  complete: 'Complete',
  blocked: 'Blocked',
  on_hold: 'On Hold',
}
const statusColors: Record<TaskStatus, string> = {
  not_started: 'bg-slate-100 text-slate-700',
  in_progress: 'bg-blue-100 text-blue-700',
  complete: 'bg-green-100 text-green-700',
  blocked: 'bg-red-100 text-red-700',
  on_hold: 'bg-yellow-100 text-yellow-700',
}

/** Opens the detail panel when a browser notification is clicked. */
export function useOpenTaskFromNotification(tasks: TaskWithLastComment[], open: (t: TaskWithLastComment) => void) {
  useEffect(() => {
    const handler = (event: Event) => {
      const id = (event as CustomEvent<{ taskId: string }>).detail.taskId
      const t = tasks.find((x) => x.id === id)
      if (t) open(t)
    }
    window.addEventListener('open-task', handler)
    return () => window.removeEventListener('open-task', handler)
  }, [tasks, open])
}

export function ActionErrorBanner() {
  const { actionError, clearActionError } = useTasks()
  if (!actionError) return null
  return (
    <div role="alert" className="mb-3 flex items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      <span className="flex items-center gap-2">
        <AlertCircle className="h-4 w-4 flex-shrink-0" />
        {actionError}
      </span>
      <button type="button" onClick={clearActionError} className="text-red-500 hover:text-red-700" aria-label="Dismiss">
        <XCircle className="h-4 w-4" />
      </button>
    </div>
  )
}

export function MigrationBanner() {
  const { needsMigration } = useTasks()
  if (!needsMigration) return null
  return (
    <div className="mb-3 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
      <DbIcon className="h-4 w-4 mt-0.5 flex-shrink-0" />
      <span>
        One-time setup needed for to-dos: run <code className="font-mono text-xs">supabase/migrations/004_add_todos.sql</code> in
        the Supabase SQL Editor, then reload.
      </span>
    </div>
  )
}

export function Section({
  title,
  count,
  tone = 'default',
  right,
  children,
  collapsible = false,
  defaultOpen = true,
}: {
  title: string
  count?: number
  tone?: 'default' | 'danger' | 'muted'
  right?: ReactNode
  children: ReactNode
  collapsible?: boolean
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  const heading = (
    <span
      className={cn(
        'flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide',
        tone === 'danger' ? 'text-red-600' : tone === 'muted' ? 'text-slate-400' : 'text-slate-500'
      )}
    >
      {collapsible && (open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />)}
      {title}
      {count !== undefined && <span className="font-normal normal-case tracking-normal">({count})</span>}
    </span>
  )
  return (
    <section className="mb-4">
      <div className="mb-1.5 flex items-center justify-between px-1">
        {collapsible ? (
          <button type="button" onClick={() => setOpen(!open)} className="hover:text-slate-700">
            {heading}
          </button>
        ) : (
          heading
        )}
        {right}
      </div>
      {open && <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">{children}</div>}
    </section>
  )
}

// ---------------------------------------------------------------------------
// "By time" / "My order" toggle (remembered per section in this browser)
// ---------------------------------------------------------------------------

type OrderMode = 'time' | 'mine'
interface TodayPrefs {
  todos: OrderMode
  tasks: OrderMode
}
const PREFS_KEY = 'todayViewPrefs'
const DEFAULT_PREFS: TodayPrefs = { todos: 'time', tasks: 'time' }

function useTodayPrefs() {
  const [prefs, setPrefs] = useState<TodayPrefs>(DEFAULT_PREFS)
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null')
      // Reading browser storage after mount (not available during SSR)
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved) setPrefs({ ...DEFAULT_PREFS, ...saved })
    } catch {
      /* ignore */
    }
  }, [])
  const update = (key: keyof TodayPrefs, value: OrderMode) => {
    setPrefs((prev) => {
      const next = { ...prev, [key]: value }
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next))
      } catch {
        /* ignore */
      }
      return next
    })
  }
  return [prefs, update] as const
}

function OrderToggle({ value, onChange }: { value: OrderMode; onChange: (v: OrderMode) => void }) {
  return (
    <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[11px]" role="group" aria-label="Sort order">
      {(
        [
          ['time', 'By time'],
          ['mine', 'My order'],
        ] as const
      ).map(([v, label]) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          aria-pressed={value === v}
          className={cn(
            'rounded px-2 py-0.5 transition-colors',
            value === v ? 'bg-slate-800 text-white' : 'text-slate-500 hover:text-slate-800'
          )}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

function SortMigrationNote() {
  return (
    <p className="border-b border-amber-100 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
      To save your order, run <code className="font-mono">supabase/migrations/005_add_sort_order.sql</code> in the Supabase SQL
      Editor once, then reload.
    </p>
  )
}

// ---------------------------------------------------------------------------
// Compact project-task row for the Today page
// ---------------------------------------------------------------------------

function ProjectTaskRow({
  task,
  onOpen,
  dragHandle,
}: {
  task: TaskWithLastComment
  onOpen: (t: TaskWithLastComment) => void
  dragHandle?: ReactNode
}) {
  const { projects, updateTask, addComment, now } = useTasks()
  const project = projects.find((p) => p.id === task.project_id)
  const done = task.status === 'complete'
  const late = isOverdue(task, now)

  return (
    <div
      onClick={() => onOpen(task)}
      className={cn(
        'group flex items-center gap-2 sm:gap-3 px-3 py-2.5 border-b border-slate-100 last:border-b-0 cursor-pointer transition-colors',
        late ? 'bg-red-50 hover:bg-red-100' : 'hover:bg-slate-50'
      )}
    >
      {dragHandle}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          updateTask(task, { status: done ? 'in_progress' : 'complete' })
        }}
        aria-label={done ? 'Reopen task' : 'Mark complete'}
        title={done ? 'Reopen task' : 'Mark complete'}
        className="flex-shrink-0 text-slate-400 hover:text-green-600"
      >
        {done ? <CheckCircle2 className="h-5 w-5 text-green-600" /> : <Circle className="h-5 w-5" />}
      </button>
      <div className="min-w-0 flex-1">
        <p className={cn('text-sm font-medium text-slate-900 line-clamp-1', done && 'line-through text-slate-400')}>{task.title}</p>
        <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
          {project ? (
            <span className="flex items-center gap-1 min-w-0">
              <span className="h-2.5 w-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: project.color }} />
              <span className="truncate">{project.name}</span>
            </span>
          ) : (
            <span className="text-slate-400">No project</span>
          )}
          <InlineSelectCell<TaskStatus>
            ariaLabel="Change status"
            value={task.status}
            onChange={(status) => updateTask(task, { status })}
            options={(Object.keys(statusLabels) as TaskStatus[]).map((s) => ({
              value: s,
              label: <Badge className={cn(statusColors[s], 'text-xs px-2 py-0.5')}>{statusLabels[s]}</Badge>,
            }))}
          >
            <Badge className={cn(statusColors[task.status], 'text-[10px] px-1.5 py-0')}>{statusLabels[task.status]}</Badge>
          </InlineSelectCell>
        </div>
        <div className="-ml-1">
          <InlineCommentCell
            lastComment={task.lastComment?.content ?? null}
            lastCommentAt={task.lastComment?.created_at ?? null}
            onAdd={(content) => addComment(task, content)}
          >
            {task.lastComment ? (
              <span className="flex items-center gap-1 text-xs text-slate-500">
                <MessageSquare className="h-3 w-3 flex-shrink-0" />
                <span className="line-clamp-1">{task.lastComment.content}</span>
              </span>
            ) : (
              <span className="flex items-center gap-1 text-xs text-slate-400 sm:opacity-0 sm:group-hover:opacity-100">
                <MessageSquare className="h-3 w-3" />
                Add comment
              </span>
            )}
          </InlineCommentCell>
        </div>
      </div>
      <div className="flex-shrink-0">
        {done && task.completed_at ? (
          <span className="text-xs text-slate-400 whitespace-nowrap">Done {friendlyDue(task.completed_at)}</span>
        ) : (
          <InlineDueDateCell dueDate={task.due_date} isOverdue={late} onSave={(due_date) => updateTask(task, { due_date })}>
            {task.due_date ? (
              <span className={cn('flex items-center gap-1 text-xs sm:text-sm whitespace-nowrap', late ? 'text-red-600 font-semibold' : 'text-slate-600')}>
                {late && <AlertCircle className="h-3.5 w-3.5" />}
                {friendlyDue(task.due_date)}
              </span>
            ) : (
              <span className="text-xs sm:text-sm text-slate-400">No due date</span>
            )}
          </InlineDueDateCell>
        )}
      </div>
      <div className="flex-shrink-0 w-7" onClick={(e) => e.stopPropagation()}>
        {!done && <SnoozeMenu onSnooze={(due_date) => updateTask(task, { due_date })} current={task.due_date} />}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Today page
// ---------------------------------------------------------------------------

export function TodayView() {
  const { tasks, loading, error, refresh, now, reorderTasks, canReorder } = useTasks()
  const [selected, setSelected] = useState<TaskWithLastComment | null>(null)
  const [prefs, setPref] = useTodayPrefs()
  useOpenTaskFromNotification(tasks, setSelected)

  const { todoGroups, openTodos, openTodoCount, projectTasks, doneToday } = useMemo(() => {
    const openTodos = tasks
      .filter((t) => isTodo(t) && t.status !== 'complete')
      .sort(prefs.todos === 'mine' ? byManualOrder : byDueThenCreated)
    const groups: Record<DueBucket, TaskWithLastComment[]> = { overdue: [], today: [], upcoming: [], none: [] }
    openTodos.forEach((t) => groups[dueBucket(t, now)].push(t))
    const proj = tasks
      .filter((t) => !isTodo(t) && t.status !== 'complete' && (isDueTodayOrOverdue(t, now) || t.status === 'in_progress'))
      .sort(prefs.tasks === 'mine' ? byManualOrder : byDueThenCreated)
    const done = tasks
      .filter(completedToday)
      .sort((a, b) => new Date(b.completed_at!).getTime() - new Date(a.completed_at!).getTime())
    return { todoGroups: groups, openTodos, openTodoCount: openTodos.length, projectTasks: proj, doneToday: done }
  }, [tasks, now, prefs.todos, prefs.tasks])

  const move = (list: TaskWithLastComment[]) => (from: number, to: number) => reorderTasks(computeReorder(list, from, to))

  // Keep the panel's task fresh after edits / close it if deleted
  const selectedFresh = selected ? tasks.find((t) => t.id === selected.id) ?? null : null

  if (loading && tasks.length === 0) {
    return <div className="flex h-full items-center justify-center text-slate-500">Loading…</div>
  }
  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <p className="text-red-500">Error: {error}</p>
        <button className="text-sm underline" onClick={() => refresh()}>
          Retry
        </button>
      </div>
    )
  }

  const projOverdue = projectTasks.filter((t) => isOverdue(t, now)).length

  return (
    <div className="flex h-full">
      <div className="flex flex-1 flex-col overflow-hidden">
        <div className="border-b border-slate-200 bg-white p-2 pl-12 sm:p-4 sm:pl-4">
          <h2 className="text-lg sm:text-2xl font-semibold text-slate-900">Today</h2>
          <p className="mt-0.5 mb-3 text-xs text-slate-500">{format(now, 'EEEE, MMMM d')}</p>
          <TodoQuickAdd />
        </div>

        <div className="flex-1 overflow-y-auto p-2 sm:p-4">
          <MigrationBanner />
          <ActionErrorBanner />

          <Section
            title="To-dos"
            count={openTodoCount}
            right={
              <span className="flex items-center gap-2">
                {todoGroups.overdue.length > 0 && (
                  <span className="text-xs font-medium text-red-600">{todoGroups.overdue.length} overdue</span>
                )}
                <OrderToggle value={prefs.todos} onChange={(v) => setPref('todos', v)} />
              </span>
            }
          >
            {openTodoCount === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-slate-400">Nothing on your list. Add a to-do above.</p>
            ) : prefs.todos === 'mine' ? (
              <>
                {!canReorder && <SortMigrationNote />}
                <SortableList
                  items={openTodos}
                  onMove={move(openTodos)}
                  renderItem={(t, handle) => <TodoRow todo={t} onOpen={setSelected} dragHandle={canReorder ? handle : undefined} />}
                />
              </>
            ) : (
              (Object.keys(todoGroups) as DueBucket[])
                .filter((b) => todoGroups[b].length > 0)
                .map((b) => (
                  <div key={b}>
                    <div
                      className={cn(
                        'border-b border-slate-100 bg-slate-50/70 px-3 py-1 text-[11px] font-medium',
                        b === 'overdue' ? 'text-red-600' : 'text-slate-500'
                      )}
                    >
                      {BUCKET_LABELS[b]}
                    </div>
                    {todoGroups[b].map((t) => (
                      <TodoRow key={t.id} todo={t} onOpen={setSelected} />
                    ))}
                  </div>
                ))
            )}
          </Section>

          <Section
            title="Project tasks"
            count={projectTasks.length}
            right={
              <span className="flex items-center gap-2">
                {projOverdue > 0 && <span className="text-xs font-medium text-red-600">{projOverdue} overdue</span>}
                <OrderToggle value={prefs.tasks} onChange={(v) => setPref('tasks', v)} />
              </span>
            }
          >
            {projectTasks.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-slate-400">
                No project tasks due today or in progress.
              </p>
            ) : prefs.tasks === 'mine' ? (
              <>
                {!canReorder && <SortMigrationNote />}
                <SortableList
                  items={projectTasks}
                  onMove={move(projectTasks)}
                  renderItem={(t, handle) => <ProjectTaskRow task={t} onOpen={setSelected} dragHandle={canReorder ? handle : undefined} />}
                />
              </>
            ) : (
              projectTasks.map((t) => <ProjectTaskRow key={t.id} task={t} onOpen={setSelected} />)
            )}
          </Section>
          <p className="-mt-2 mb-4 px-1 text-[11px] text-slate-400">Shows project tasks that are overdue, due today, or In Progress.</p>

          {doneToday.length > 0 && (
            <Section title="Done today" count={doneToday.length} tone="muted" collapsible defaultOpen={false}>
              {doneToday.map((t) =>
                isTodo(t) ? (
                  <TodoRow key={t.id} todo={t} onOpen={setSelected} showCompletedAt />
                ) : (
                  <ProjectTaskRow key={t.id} task={t} onOpen={setSelected} />
                )
              )}
            </Section>
          )}
        </div>
      </div>

      {selectedFresh && (
        <TaskDetailPanel task={selectedFresh} onClose={() => setSelected(null)} onUpdate={() => refresh()} />
      )}
    </div>
  )
}
