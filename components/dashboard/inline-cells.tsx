'use client'

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { format, addDays } from 'date-fns'
import { Pencil, Check, AlertCircle, Send } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { SNOOZE_OPTIONS } from '@/lib/todo-utils'

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Stops clicks inside an editable cell from opening the task detail panel. */
const stop = (e: React.SyntheticEvent) => e.stopPropagation()

/** Time used when a date is picked without a time (matches the shortcut buttons). */
const DEFAULT_TIME = '17:00'

/** ISO timestamp -> value accepted by <input type="datetime-local"> (local time). */
function toLocalInputValue(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * Lightweight popover rendered in a portal with fixed positioning, so it is not
 * clipped by the table's horizontal-scroll container. Closes on outside click
 * and Escape (both treated as "cancel").
 */
export function CellPopover({
  anchor,
  onClose,
  children,
  width = 288,
}: {
  anchor: HTMLElement
  onClose: () => void
  children: ReactNode
  width?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.getBoundingClientRect()
      const popH = ref.current?.offsetHeight ?? 200
      const w = Math.min(width, window.innerWidth - 16)
      let left = r.left
      if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8
      left = Math.max(8, left)
      let top = r.bottom + 4
      if (top + popH > window.innerHeight - 8) top = Math.max(8, r.top - popH - 4)
      setPos({ top, left })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [anchor, width])

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current?.contains(e.target as Node)) return
      if (anchor.contains(e.target as Node)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [anchor, onClose])

  return createPortal(
    <div
      ref={ref}
      onClick={stop}
      style={{
        position: 'fixed',
        top: pos?.top ?? -9999,
        left: pos?.left ?? -9999,
        width: Math.min(width, typeof window !== 'undefined' ? window.innerWidth - 16 : width),
        zIndex: 60,
      }}
      className="rounded-md border border-slate-200 bg-white p-3 shadow-lg"
    >
      {children}
    </div>,
    document.body
  )
}

/** Wraps a cell's display value in a button that hints it is editable. */
function CellButton({
  children,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        'rounded px-1 py-0.5 text-left transition-colors hover:bg-slate-200/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 min-h-[28px] max-w-full',
        className
      )}
    >
      {children}
    </button>
  )
}

// ---------------------------------------------------------------------------
// Select-style cells (status / priority / project): pick = save
// ---------------------------------------------------------------------------

export interface SelectOption<V extends string | null> {
  value: V
  label: ReactNode
}

export function InlineSelectCell<V extends string | null>({
  value,
  options,
  onChange,
  children,
  align = 'start',
  ariaLabel,
}: {
  value: V
  options: SelectOption<V>[]
  onChange: (value: V) => void
  children: ReactNode
  align?: 'start' | 'center' | 'end'
  ariaLabel: string
}) {
  return (
    <div onClick={stop} className="inline-block max-w-[calc(100%+0.5rem)] -mx-1 align-top">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <CellButton aria-label={ariaLabel} className={align === 'center' ? 'flex justify-center' : undefined}>
            {children}
          </CellButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={align}>
          {options.map((opt, i) => (
            <div key={opt.value ?? `none-${i}`}>
              {opt.value === null && i > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem
                onSelect={() => {
                  if (opt.value !== value) onChange(opt.value)
                }}
                className="flex items-center justify-between gap-3"
              >
                <span className="flex items-center gap-2">{opt.label}</span>
                {opt.value === value && <Check className="h-4 w-4 text-slate-500" />}
              </DropdownMenuItem>
            </div>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Title cell: click opens panel, pencil (on hover) edits inline.
// Enter or blur saves; Escape cancels.
// ---------------------------------------------------------------------------

export function InlineTitleCell({
  title,
  onSave,
}: {
  title: string
  onSave: (title: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(title)
  const cancelled = useRef(false)

  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false
      return
    }
    const next = draft.trim()
    setEditing(false)
    if (next && next !== title) onSave(next)
    else setDraft(title)
  }

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        onClick={stop}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            e.currentTarget.blur()
          } else if (e.key === 'Escape') {
            cancelled.current = true
            setDraft(title)
            setEditing(false)
          }
        }}
        aria-label="Task title"
        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px] sm:text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-400"
      />
    )
  }

  return (
    <div className="group/title flex items-start gap-1.5">
      <h3 className="text-[11px] sm:text-sm font-medium text-slate-900 line-clamp-2">{title}</h3>
      <button
        type="button"
        aria-label="Edit title"
        title="Edit title"
        onClick={(e) => {
          e.stopPropagation()
          cancelled.current = false // reset in case a prior Esc's blur never fired
          setDraft(title)
          setEditing(true)
        }}
        className="flex-shrink-0 rounded p-1 -my-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 sm:opacity-0 sm:group-hover/title:opacity-100 focus-visible:opacity-100 transition-opacity"
      >
        <Pencil className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Due date cell: popover with datetime-local + shortcuts.
// Enter / Save saves; Escape or outside click cancels. Shortcuts save instantly.
// ---------------------------------------------------------------------------

export function InlineDueDateCell({
  dueDate,
  isOverdue,
  onSave,
  children,
  label = 'Due date',
}: {
  dueDate: string | null
  isOverdue: boolean
  onSave: (iso: string | null) => void
  /** Optional custom display for the cell button (defaults to the formatted date). */
  children?: ReactNode
  /** Heading shown in the popover. */
  label?: string
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  // Date and time are separate inputs so picking just a date is enough to save
  // (a combined datetime-local input is invalid until every segment, incl. AM/PM, is filled).
  const [dateDraft, setDateDraft] = useState('')
  const [timeDraft, setTimeDraft] = useState(DEFAULT_TIME)

  const open = (el: HTMLElement) => {
    const local = toLocalInputValue(dueDate) // 'yyyy-MM-ddTHH:mm' or ''
    setDateDraft(local ? local.slice(0, 10) : '')
    setTimeDraft(local ? local.slice(11, 16) : DEFAULT_TIME)
    setAnchor(el)
  }
  const close = () => setAnchor(null)

  const save = (iso: string | null) => {
    close()
    const unchanged =
      (iso === null && dueDate === null) ||
      (iso !== null && dueDate !== null && new Date(iso).getTime() === new Date(dueDate).getTime())
    if (!unchanged) onSave(iso)
  }

  const saveDraft = () => {
    // No date picked: nothing to save (use Clear to remove an existing date).
    if (!dateDraft) return close()
    const d = new Date(`${dateDraft}T${timeDraft || DEFAULT_TIME}`)
    if (isNaN(d.getTime())) return close()
    save(d.toISOString())
  }

  /** Shortcut dates keep the existing time of day, defaulting to 5:00 PM. */
  const shortcut = (daysFromToday: number) => {
    const base = addDays(new Date(), daysFromToday)
    const existing = dueDate ? new Date(dueDate) : null
    base.setHours(existing ? existing.getHours() : 17, existing ? existing.getMinutes() : 0, 0, 0)
    save(base.toISOString())
  }

  return (
    <div onClick={stop} className="inline-block max-w-[calc(100%+0.5rem)] -mx-1 align-top">
      <CellButton
        aria-label="Edit due date"
        aria-expanded={!!anchor}
        onClick={(e) => (anchor ? close() : open(e.currentTarget))}
      >
        {children ?? (dueDate ? (
          <span className={`flex items-center space-x-0.5 sm:space-x-2 ${isOverdue ? 'text-red-600 font-semibold' : ''}`}>
            {isOverdue && <AlertCircle className="h-3 w-3 sm:h-4 sm:w-4 text-red-600 flex-shrink-0" />}
            <span className={`text-[10px] sm:text-sm ${isOverdue ? 'text-red-600' : 'text-slate-600'}`}>
              {format(new Date(dueDate), 'MMM d, yyyy')}
              {isOverdue && <span className="ml-0.5 sm:ml-2 text-[9px] sm:text-xs">(Overdue)</span>}
            </span>
          </span>
        ) : (
          <span className="text-[10px] sm:text-sm text-slate-400">No due date</span>
        ))}
      </CellButton>

      {anchor && (
        <CellPopover anchor={anchor} onClose={close}>
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              saveDraft()
            }}
            className="space-y-3"
          >
            <label className="block text-xs font-medium text-slate-500">{label}</label>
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
            <div className="flex flex-wrap gap-1.5">
              {[
                ['Today', 0],
                ['Tomorrow', 1],
                ['Next week', 7],
              ].map(([text, days]) => (
                <Button
                  key={text}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => shortcut(days as number)}
                >
                  {text}
                </Button>
              ))}
            </div>
            {dueDate && (
              <div>
                <p className="mb-1.5 text-xs font-medium text-slate-500">Snooze</p>
                <div className="flex flex-wrap gap-1.5">
                  {SNOOZE_OPTIONS.map((o) => (
                    <Button
                      key={o.key}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => save(o.get().toISOString())}
                    >
                      {o.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}
            <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-slate-500"
                onClick={() => save(null)}
                disabled={!dueDate}
              >
                Clear
              </Button>
              <div className="flex gap-1.5">
                <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={close}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" className="h-7 px-3 text-xs" disabled={!dateDraft}>
                  Save
                </Button>
              </div>
            </div>
          </form>
        </CellPopover>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Comment cell: popover showing the latest comment + quick add input.
// Enter posts; Escape or outside click cancels.
// ---------------------------------------------------------------------------

export function InlineCommentCell({
  lastComment,
  lastCommentAt,
  onAdd,
  children,
  placeholder = 'Add a comment and press Enter...',
}: {
  lastComment: string | null
  lastCommentAt: string | null
  onAdd: (content: string) => Promise<boolean>
  /** Optional custom display for the cell button (defaults to the comment text). */
  children?: ReactNode
  placeholder?: string
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [draft, setDraft] = useState('')
  const [posting, setPosting] = useState(false)

  const close = () => setAnchor(null)

  const submit = async () => {
    const content = draft.trim()
    if (!content || posting) return
    setPosting(true)
    const ok = await onAdd(content)
    setPosting(false)
    if (ok) {
      setDraft('')
      close()
    }
  }

  return (
    <div onClick={stop} className="inline-block max-w-[calc(100%+0.5rem)] -mx-1 align-top">
      <CellButton
        aria-label="Add comment"
        aria-expanded={!!anchor}
        onClick={(e) => (anchor ? close() : setAnchor(e.currentTarget))}
      >
        {children ?? (lastComment ? (
          <p className="text-xs sm:text-sm text-slate-600 line-clamp-1">{lastComment}</p>
        ) : (
          <span className="text-xs sm:text-sm text-slate-400">No comments</span>
        ))}
      </CellButton>

      {anchor && (
        <CellPopover anchor={anchor} onClose={close} width={340}>
          <div className="space-y-3">
            {lastComment && (
              <div className="rounded-md bg-slate-50 p-2">
                <p className="text-xs text-slate-400 mb-1">
                  Latest{lastCommentAt ? ` · ${format(new Date(lastCommentAt), 'MMM d, h:mm a')}` : ''}
                </p>
                <p className="text-sm text-slate-700 whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
                  {lastComment}
                </p>
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                submit()
              }}
              className="flex gap-1.5"
            >
              <input
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={placeholder}
                disabled={posting}
                className="flex-1 min-w-0 rounded-md border border-slate-300 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
              />
              <Button type="submit" size="sm" className="h-8 px-2" disabled={posting || !draft.trim()} aria-label="Post comment">
                <Send className="h-4 w-4" />
              </Button>
            </form>
          </div>
        </CellPopover>
      )}
    </div>
  )
}
