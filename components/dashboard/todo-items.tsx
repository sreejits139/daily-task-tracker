'use client'

import { useRef, useState, type ReactNode } from 'react'
import { format, isToday, isTomorrow, isYesterday, isThisYear } from 'date-fns'
import {
  AlarmClock,
  AlertCircle,
  Check,
  Circle,
  CheckCircle2,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Trash2,
  FolderInput,
  PanelRight,
  CalendarClock,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InlineTitleCell, InlineDueDateCell, InlineCommentCell, CellPopover } from './inline-cells'
import { useTasks, type TaskWithLastComment } from './tasks-provider'
import { SNOOZE_OPTIONS, WHEN_LABELS, availableWhenKeys, resolveWhen, isOverdue, type WhenKey } from '@/lib/todo-utils'
import { cn } from '@/lib/utils'

// ---------------------------------------------------------------------------
// Date label: "Today 3:00 PM", "Tomorrow 9:00 AM", "Fri, Dec 18 10:00 AM"
// ---------------------------------------------------------------------------

export function friendlyDue(iso: string) {
  const d = new Date(iso)
  const time = format(d, 'h:mm a')
  if (isToday(d)) return `Today ${time}`
  if (isTomorrow(d)) return `Tomorrow ${time}`
  if (isYesterday(d)) return `Yesterday ${time}`
  return format(d, isThisYear(d) ? 'EEE, MMM d' : 'MMM d, yyyy') + ` ${time}`
}

// ---------------------------------------------------------------------------
// Quick add: one line + optional "when", Enter to add
// ---------------------------------------------------------------------------

export function TodoQuickAdd({ autoFocus = false }: { autoFocus?: boolean }) {
  const { createTask, now } = useTasks()
  const [title, setTitle] = useState('')
  const [picked, setWhen] = useState<WhenKey>(() => (availableWhenKeys().includes('today') ? 'today' : 'tomorrow'))
  // Re-evaluated every minute: once 5 PM passes, "Today 5:00 PM" drops out of the
  // options, so fall back instead of silently creating an already-overdue to-do.
  const keys = availableWhenKeys(now)
  const when: WhenKey = keys.includes(picked) ? picked : 'tomorrow'
  const [custom, setCustom] = useState('')
  const [saving, setSaving] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const t = title.trim()
    if (!t || saving) return
    if (when === 'custom' && !custom) return
    setSaving(true)
    const ok = await createTask({
      title: t,
      kind: 'todo',
      status: 'not_started',
      priority: null,
      project_id: null,
      due_date: resolveWhen(when, custom),
    })
    setSaving(false)
    if (ok) setTitle('')
  }

  return (
    <form onSubmit={submit} className="flex flex-col sm:flex-row gap-2">
      <div className="relative flex-1">
        <Plus className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
        <Input
          autoFocus={autoFocus}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Add a to-do… e.g. Retest the fixes on JIRA-1234"
          disabled={saving}
          className="pl-9 h-10"
          aria-label="New to-do"
        />
      </div>
      <div className="flex gap-2">
        <select
          value={when}
          onChange={(e) => setWhen(e.target.value as WhenKey)}
          aria-label="Remind me"
          className="h-10 rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-400"
        >
          {keys.map((k) => (
            <option key={k} value={k}>
              {k === 'none' ? 'No reminder' : WHEN_LABELS[k]}
            </option>
          ))}
        </select>
        {when === 'custom' && (
          <input
            type="datetime-local"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            aria-label="Custom date and time"
            className="h-10 rounded-md border border-slate-300 bg-white px-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
          />
        )}
        <Button type="submit" className="h-10" disabled={!title.trim() || saving || (when === 'custom' && !custom)}>
          {saving ? 'Adding…' : 'Add'}
        </Button>
      </div>
    </form>
  )
}

// ---------------------------------------------------------------------------
// One to-do row
// ---------------------------------------------------------------------------

export function TodoRow({
  todo,
  onOpen,
  showCompletedAt = false,
  dragHandle,
}: {
  todo: TaskWithLastComment
  onOpen: (t: TaskWithLastComment) => void
  showCompletedAt?: boolean
  /** Grip shown when the list is in "My order" mode. */
  dragHandle?: ReactNode
}) {
  const { updateTask, deleteTask, addComment, projects, now } = useTasks()
  const done = todo.status === 'complete'
  const late = isOverdue(todo, now)

  const toggleDone = () => updateTask(todo, { status: done ? 'not_started' : 'complete' })
  const setDue = (iso: string | null) => updateTask(todo, { due_date: iso })

  return (
    <div
      onClick={() => onOpen(todo)}
      className={cn(
        'group flex items-start gap-2 sm:gap-3 px-3 py-2.5 border-b border-slate-100 last:border-b-0 cursor-pointer transition-colors',
        late ? 'bg-red-50 hover:bg-red-100' : 'hover:bg-slate-50'
      )}
    >
      {dragHandle}
      {/* Done toggle */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          toggleDone()
        }}
        aria-label={done ? 'Mark as not done' : 'Mark as done'}
        title={done ? 'Mark as not done' : 'Mark as done'}
        className="mt-0.5 flex-shrink-0 rounded-full text-slate-400 hover:text-green-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
      >
        {done ? (
          <CheckCircle2 className="h-5 w-5 text-green-600" />
        ) : (
          <span className="relative block h-5 w-5">
            <Circle className="h-5 w-5" />
            <Check className="absolute inset-0 m-auto h-3 w-3 opacity-0 group-hover:opacity-60" />
          </span>
        )}
      </button>

      {/* Title + latest note */}
      <div className="min-w-0 flex-1">
        <div className={cn(done && 'line-through text-slate-400 [&_h3]:text-slate-400')}>
          <InlineTitleCell title={todo.title} onSave={(title) => updateTask(todo, { title })} />
        </div>
        <div className="mt-0.5 -ml-1">
          <InlineCommentCell
            lastComment={todo.lastComment?.content ?? null}
            lastCommentAt={todo.lastComment?.created_at ?? null}
            onAdd={(content) => addComment(todo, content)}
            placeholder="Add a progress note and press Enter…"
          >
            {todo.lastComment ? (
              <span className="flex items-center gap-1 text-xs text-slate-500">
                <MessageSquare className="h-3 w-3 flex-shrink-0" />
                <span className="line-clamp-1">{todo.lastComment.content}</span>
              </span>
            ) : (
              <span className="flex items-center gap-1 text-xs text-slate-400 sm:opacity-0 sm:group-hover:opacity-100">
                <MessageSquare className="h-3 w-3" />
                Add note
              </span>
            )}
          </InlineCommentCell>
        </div>
      </div>

      {/* Due / reminder */}
      <div className="flex-shrink-0 text-right">
        {showCompletedAt && done && todo.completed_at ? (
          <span className="text-xs text-slate-400 whitespace-nowrap">Done {friendlyDue(todo.completed_at)}</span>
        ) : (
          <InlineDueDateCell dueDate={todo.due_date} isOverdue={late} onSave={setDue} label="Remind me">
            {todo.due_date ? (
              <span
                className={cn(
                  'flex items-center gap-1 text-xs sm:text-sm whitespace-nowrap',
                  late ? 'text-red-600 font-semibold' : 'text-slate-600'
                )}
              >
                {late && <AlertCircle className="h-3.5 w-3.5" />}
                {friendlyDue(todo.due_date)}
              </span>
            ) : (
              <span className="flex items-center gap-1 text-xs sm:text-sm text-slate-400 whitespace-nowrap">
                <CalendarClock className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Set time</span>
              </span>
            )}
          </InlineDueDateCell>
        )}
      </div>

      {/* Actions */}
      <div className="flex flex-shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
        {!done && <SnoozeMenu onSnooze={setDue} current={todo.due_date} />}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="More actions"
              title="More"
              className="rounded p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onSelect={() => onOpen(todo)}>
              <PanelRight className="h-4 w-4 mr-2" /> Open details
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={toggleDone}>
              <CheckCircle2 className="h-4 w-4 mr-2" /> {done ? 'Mark as not done' : 'Mark as done'}
            </DropdownMenuItem>
            {todo.due_date && (
              <DropdownMenuItem onSelect={() => setDue(null)}>
                <AlarmClock className="h-4 w-4 mr-2" /> Remove reminder
              </DropdownMenuItem>
            )}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <FolderInput className="h-4 w-4 mr-2" /> Turn into project task
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
                {projects.map((p) => (
                  <DropdownMenuItem
                    key={p.id}
                    onSelect={() => updateTask(todo, { kind: 'task', project_id: p.id, priority: 'medium' })}
                  >
                    <span className="mr-2 h-3 w-3 rounded-full flex-shrink-0" style={{ backgroundColor: p.color }} />
                    {p.name}
                  </DropdownMenuItem>
                ))}
                {projects.length > 0 && <DropdownMenuSeparator />}
                <DropdownMenuItem onSelect={() => updateTask(todo, { kind: 'task', project_id: null, priority: 'medium' })}>
                  <span className="text-slate-500">No project</span>
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-red-600 focus:text-red-700"
              onSelect={() => {
                if (confirm(`Delete "${todo.title}"?`)) deleteTask(todo)
              }}
            >
              <Trash2 className="h-4 w-4 mr-2" /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Snooze menu (used for to-dos and project tasks)
// ---------------------------------------------------------------------------

/** 'yyyy-MM-dd' and 'HH:mm' for a Date, in local time. */
function localParts(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  }
}

export function SnoozeMenu({
  onSnooze,
  current = null,
  className,
}: {
  onSnooze: (iso: string) => void
  /** Current due date, used to prefill the custom picker when it is in the future. */
  current?: string | null
  className?: string
}) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const openingCustom = useRef(false)
  const [customAnchor, setCustomAnchor] = useState<HTMLElement | null>(null)
  const [dateDraft, setDateDraft] = useState('')
  const [timeDraft, setTimeDraft] = useState('09:00')

  const openCustom = () => {
    const now = new Date()
    let start = current ? new Date(current) : null
    if (!start || start.getTime() <= now.getTime()) {
      start = new Date(now)
      start.setDate(start.getDate() + 1)
      start.setHours(9, 0, 0, 0)
    }
    const parts = localParts(start)
    setDateDraft(parts.date)
    setTimeDraft(parts.time)
    openingCustom.current = true
    // Wait for the menu to finish closing before showing the picker
    setTimeout(() => {
      if (triggerRef.current) setCustomAnchor(triggerRef.current)
    }, 0)
  }

  const saveCustom = () => {
    if (!dateDraft) return
    const d = new Date(`${dateDraft}T${timeDraft || '09:00'}`)
    if (isNaN(d.getTime())) return
    setCustomAnchor(null)
    onSnooze(d.toISOString())
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            ref={triggerRef}
            type="button"
            onClick={(e) => e.stopPropagation()}
            aria-label="Snooze"
            title="Snooze"
            className={cn('rounded p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700', className)}
          >
            <AlarmClock className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onClick={(e) => e.stopPropagation()}
          onCloseAutoFocus={(e) => {
            // Let the custom picker keep focus instead of jumping back to the button
            if (openingCustom.current) {
              e.preventDefault()
              openingCustom.current = false
            }
          }}
        >
          <DropdownMenuLabel className="text-xs text-slate-500">Snooze until…</DropdownMenuLabel>
          {SNOOZE_OPTIONS.map((o) => (
            <DropdownMenuItem key={o.key} onSelect={() => onSnooze(o.get().toISOString())}>
              {o.label}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={openCustom}>
            <CalendarClock className="mr-2 h-4 w-4" />
            Custom…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {customAnchor && (
        <CellPopover anchor={customAnchor} onClose={() => setCustomAnchor(null)}>
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              saveCustom()
            }}
            className="space-y-3"
          >
            <label className="block text-xs font-medium text-slate-500">Snooze until</label>
            <div className="flex gap-1.5">
              <input
                type="date"
                autoFocus
                aria-label="Date"
                value={dateDraft}
                onChange={(e) => setDateDraft(e.target.value)}
                className="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
              />
              <input
                type="time"
                aria-label="Time"
                value={timeDraft}
                onChange={(e) => setTimeDraft(e.target.value)}
                className="w-[7.5rem] rounded-md border border-slate-300 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
              />
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
              <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setCustomAnchor(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" className="h-7 px-3 text-xs" disabled={!dateDraft}>
                Snooze
              </Button>
            </div>
          </form>
        </CellPopover>
      )}
    </>
  )
}
