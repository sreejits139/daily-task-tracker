'use client'

import { useEffect, useMemo, useState } from 'react'
import { Search, ArrowUpDown } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { TaskDetailPanel } from './task-detail-panel'
import { TodoQuickAdd, TodoRow } from './todo-items'
import { useTasks, type TaskWithLastComment } from './tasks-provider'
import { ActionErrorBanner, MigrationBanner, Section, useOpenTaskFromNotification } from './today-view'
import { byDueThenCreated, dueBucket, isTodo, type DueBucket } from '@/lib/todo-utils'
import { cn } from '@/lib/utils'

type Filter = 'open' | 'overdue' | 'today' | 'upcoming' | 'none' | 'done' | 'all'
type Sort = 'due' | 'created' | 'title'

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'open', label: 'Open' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Today' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'none', label: 'No date' },
  { key: 'done', label: 'Completed' },
  { key: 'all', label: 'All' },
]

const SORTS: Record<Sort, string> = {
  due: 'Reminder time',
  created: 'Newest first',
  title: 'Title A–Z',
}

const PREFS_KEY = 'todosViewPrefs'

export function TodosView() {
  const { tasks, loading, error, refresh, now } = useTasks()
  const [selected, setSelected] = useState<TaskWithLastComment | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('open')
  const [sort, setSort] = useState<Sort>('due')
  useOpenTaskFromNotification(tasks, setSelected)

  // Remember filter + sort per browser (read after mount to avoid a hydration mismatch)
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    try {
      const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null')
      if (saved?.filter) setFilter(saved.filter)
      if (saved?.sort) setSort(saved.sort)
    } catch {
      /* ignore */
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [])
  const savePrefs = (next: { filter?: Filter; sort?: Sort }) => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ filter, sort, ...next }))
    } catch {
      /* ignore */
    }
  }

  const todos = useMemo(() => tasks.filter(isTodo), [tasks])

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { open: 0, overdue: 0, today: 0, upcoming: 0, none: 0, done: 0, all: todos.length }
    todos.forEach((t) => {
      if (t.status === 'complete') c.done++
      else {
        c.open++
        c[dueBucket(t, now)]++
      }
    })
    return c
  }, [todos, now])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = todos.filter((t) => {
      const done = t.status === 'complete'
      switch (filter) {
        case 'open':
          if (done) return false
          break
        case 'done':
          if (!done) return false
          break
        case 'all':
          break
        default:
          if (done || dueBucket(t, now) !== filter) return false
      }
      if (!q) return true
      return (
        t.title.toLowerCase().includes(q) ||
        (t.description?.toLowerCase().includes(q) ?? false) ||
        (t.lastComment?.content?.toLowerCase().includes(q) ?? false)
      )
    })
    const sorted = [...list]
    if (sort === 'title') sorted.sort((a, b) => a.title.localeCompare(b.title))
    else if (sort === 'created') sorted.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    else if (filter === 'done')
      sorted.sort((a, b) => new Date(b.completed_at ?? b.updated_at).getTime() - new Date(a.completed_at ?? a.updated_at).getTime())
    else sorted.sort(byDueThenCreated)
    // Open items before completed ones in "All"
    if (filter === 'all') sorted.sort((a, b) => Number(a.status === 'complete') - Number(b.status === 'complete'))
    return sorted
  }, [todos, filter, query, sort, now])

  // Group by bucket only for the default "Open" + reminder-time sort, like Today
  const grouped = filter === 'open' && sort === 'due' && !query.trim()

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

  const renderRows = (list: TaskWithLastComment[]) =>
    list.map((t) => <TodoRow key={t.id} todo={t} onOpen={setSelected} showCompletedAt={filter === 'done'} />)

  return (
    <div className="flex h-full">
      <div className="flex flex-1 flex-col overflow-hidden">
        <div className="border-b border-slate-200 bg-white p-2 pl-12 sm:p-4 sm:pl-4">
          <h2 className="text-lg sm:text-2xl font-semibold text-slate-900">To-dos</h2>
          <p className="mt-0.5 mb-3 text-xs text-slate-500">
            {counts.open} open · {counts.done} completed
          </p>
          <TodoQuickAdd />

          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search to-dos and notes…"
                className="h-9 pl-9 text-sm"
              />
            </div>
            <label className="flex items-center gap-1.5 text-xs text-slate-500">
              <ArrowUpDown className="h-3.5 w-3.5" />
              <select
                value={sort}
                onChange={(e) => {
                  const v = e.target.value as Sort
                  setSort(v)
                  savePrefs({ sort: v })
                }}
                aria-label="Sort"
                className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-400"
              >
                {(Object.keys(SORTS) as Sort[]).map((s) => (
                  <option key={s} value={s}>
                    {SORTS[s]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="mt-2 flex gap-1.5 overflow-x-auto pb-0.5">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => {
                  setFilter(f.key)
                  savePrefs({ filter: f.key })
                }}
                className={cn(
                  'whitespace-nowrap rounded-full border px-3 py-1 text-xs transition-colors',
                  filter === f.key
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : f.key === 'overdue' && counts.overdue > 0
                    ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                )}
              >
                {f.label} <span className="opacity-70">{counts[f.key]}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 sm:p-4">
          <MigrationBanner />
          <ActionErrorBanner />

          {visible.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">
              {query ? 'No to-dos match your search.' : filter === 'done' ? 'No completed to-dos yet.' : 'Nothing here. Add a to-do above.'}
            </div>
          ) : grouped ? (
            (['overdue', 'today', 'upcoming', 'none'] as DueBucket[]).map((b) => {
              const list = visible.filter((t) => dueBucket(t, now) === b)
              if (!list.length) return null
              const titles: Record<DueBucket, string> = { overdue: 'Overdue', today: 'Today', upcoming: 'Upcoming', none: 'No date' }
              return (
                <Section key={b} title={titles[b]} count={list.length} tone={b === 'overdue' ? 'danger' : 'default'}>
                  {renderRows(list)}
                </Section>
              )
            })
          ) : (
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">{renderRows(visible)}</div>
          )}
        </div>
      </div>

      {selectedFresh && <TaskDetailPanel task={selectedFresh} onClose={() => setSelected(null)} onUpdate={() => refresh()} />}
    </div>
  )
}
