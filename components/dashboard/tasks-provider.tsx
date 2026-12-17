'use client'

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import { getNotificationService } from '@/lib/notifications'
import { isDueTodayOrOverdue, isOverdue, isTodo } from '@/lib/todo-utils'
import type { Database } from '@/lib/database.types'

type Task = Database['public']['Tables']['tasks']['Row']
type TaskInsert = Database['public']['Tables']['tasks']['Insert']
type TaskUpdate = Database['public']['Tables']['tasks']['Update']
type Activity = Database['public']['Tables']['task_activities']['Row']
type Project = Database['public']['Tables']['projects']['Row']

export interface TaskWithLastComment extends Task {
  lastComment?: Activity
}

export interface TaskCounts {
  /** Open to-dos + project tasks that are overdue or due today */
  today: number
  todayOverdue: number
  /** Open to-dos that are overdue or due today */
  todos: number
  todosOverdue: number
}

interface TasksContextValue {
  userId: string
  tasks: TaskWithLastComment[]
  projects: Project[]
  loading: boolean
  error: string | null
  /** True when the DB doesn't have the `kind` column yet (migration 004 not run). */
  needsMigration: boolean
  counts: TaskCounts
  /** Ticks every minute so time-based UI (overdue, due today) stays current. */
  now: Date
  refresh: () => Promise<void>
  createTask: (insert: Omit<TaskInsert, 'user_id'>) => Promise<boolean>
  updateTask: (task: Task, changes: TaskUpdate) => Promise<boolean>
  deleteTask: (task: Task) => Promise<boolean>
  addComment: (task: Task, content: string) => Promise<boolean>
  /** Saves new manual positions (drag and drop). */
  reorderTasks: (orders: { id: string; sort_order: number }[]) => Promise<boolean>
  /** False until migration 005 (sort_order) has been run. */
  canReorder: boolean
  actionError: string | null
  clearActionError: () => void
}

const TasksContext = createContext<TasksContextValue | null>(null)

export function useTasks() {
  const ctx = useContext(TasksContext)
  if (!ctx) throw new Error('useTasks must be used inside <TasksProvider>')
  return ctx
}

const MIGRATION_HINT =
  'To-dos need a one-time database update: run supabase/migrations/004_add_todos.sql in the Supabase SQL Editor.'

function friendlyError(message: string) {
  if (/sort_order/i.test(message)) return SORT_MIGRATION_HINT
  return /kind/i.test(message) ? MIGRATION_HINT : message
}

const SORT_MIGRATION_HINT =
  'Drag-to-reorder needs a one-time database update: run supabase/migrations/005_add_sort_order.sql in the Supabase SQL Editor.'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapRpcRow(row: any): TaskWithLastComment {
  return {
    id: row.id,
    user_id: row.user_id,
    project_id: row.project_id,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    due_date: row.due_date,
    reminder_date: row.reminder_date,
    completed_at: row.completed_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    kind: row.kind ?? 'task',
    sort_order: row.sort_order ?? null,
    lastComment: row.last_comment_id
      ? {
          id: row.last_comment_id,
          content: row.last_comment_content,
          created_at: row.last_comment_created_at,
          task_id: row.id,
          user_id: row.user_id,
          activity_type: 'comment',
          old_value: null,
          new_value: null,
        }
      : undefined,
  }
}

export function TasksProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const supabase = useMemo(() => createClient(), [])
  const channelId = useId()
  const [tasks, setTasks] = useState<TaskWithLastComment[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [needsMigration, setNeedsMigration] = useState(false)
  const [canReorder, setCanReorder] = useState(true)
  const [actionError, setActionError] = useState<string | null>(null)
  const [now, setNow] = useState(() => new Date())
  const tasksRef = useRef(tasks)
  useEffect(() => {
    tasksRef.current = tasks
  }, [tasks])

  const fetchProjects = useCallback(async () => {
    const { data } = await supabase.from('projects').select('*').eq('user_id', userId).order('name')
    if (data) setProjects(data)
  }, [supabase, userId])

  const refresh = useCallback(async () => {
    const { data, error: rpcError } = await supabase.rpc('get_tasks_with_last_comment', { p_user_id: userId })
    if (rpcError) {
      // RPC missing: fall back to plain queries (tasks + their latest comment)
      const { data: rows, error: qError } = await supabase
        .from('tasks')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
      if (qError) {
        setError(qError.message)
      } else {
        const lastCommentByTask = new Map<string, Activity>()
        if (rows && rows.length > 0) {
          const { data: comments } = await supabase
            .from('task_activities')
            .select('*')
            .in('task_id', rows.map((r) => r.id))
            .eq('activity_type', 'comment')
            .order('created_at', { ascending: false })
          comments?.forEach((c) => {
            if (!lastCommentByTask.has(c.task_id)) lastCommentByTask.set(c.task_id, c)
          })
        }
        setError(null)
        setNeedsMigration(!!rows?.length && !('kind' in rows[0]))
        setCanReorder(!rows?.length || 'sort_order' in rows[0])
        setTasks(
          (rows ?? []).map((r) => ({ ...r, kind: r.kind ?? 'task', lastComment: lastCommentByTask.get(r.id) }))
        )
      }
    } else {
      setError(null)
      setNeedsMigration(!!data?.length && !('kind' in data[0]))
      setCanReorder(!data?.length || 'sort_order' in data[0])
      setTasks((data ?? []).map(mapRpcRow))
    }
    setLoading(false)
  }, [supabase, userId])

  // Realtime events arrive in bursts (e.g. one per row after a reorder): coalesce them
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current)
    refreshTimer.current = setTimeout(() => refresh(), 300)
  }, [refresh])
  useEffect(() => () => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current)
  }, [])

  // Initial load + realtime
  useEffect(() => {
    // Async loads: state is only set after the network round-trip
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh()
    fetchProjects()
    const channel = supabase
      .channel(`tasks-provider-${channelId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks', filter: `user_id=eq.${userId}` }, scheduleRefresh)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'task_activities', filter: `user_id=eq.${userId}` },
        scheduleRefresh
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'projects', filter: `user_id=eq.${userId}` }, () =>
        fetchProjects()
      )
      .subscribe()
    return () => {
      supabase.removeChannel(channel)
    }
  }, [supabase, userId, channelId, refresh, scheduleRefresh, fetchProjects])

  // Refetch when the tab comes back (realtime can drop while a laptop sleeps)
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        setNow(new Date())
        refresh()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])

  // Clock tick + reminder checks every minute
  useEffect(() => {
    const id = setInterval(() => {
      setNow(new Date())
      getNotificationService().checkTasks(tasksRef.current)
    }, 60 * 1000)
    return () => clearInterval(id)
  }, [])

  // Notifications: check whenever data changes
  useEffect(() => {
    const service = getNotificationService()
    if (projects.length) service.setProjectNames(projects)
    tasks.forEach((t) => {
      if (t.status === 'complete') service.clearTaskNotification(t.id)
    })
    if (tasks.length) service.checkTasks(tasks)
  }, [tasks, projects])

  // ---- mutations (optimistic, with rollback) ----

  const createTask = useCallback(
    async (insert: Omit<TaskInsert, 'user_id'>) => {
      const { data, error: insError } = await supabase
        .from('tasks')
        .insert({ ...insert, user_id: userId })
        .select()
        .single()
      if (insError) {
        setActionError(`Couldn't add: ${friendlyError(insError.message)}`)
        return false
      }
      if (data) setTasks((prev) => (prev.some((t) => t.id === data.id) ? prev : [{ ...data, kind: data.kind ?? 'task' }, ...prev]))
      return true
    },
    [supabase, userId]
  )

  const updateTask = useCallback(
    async (task: Task, changes: TaskUpdate) => {
      const previous = tasksRef.current.find((t) => t.id === task.id)
      const optimistic: TaskUpdate = { ...changes }
      // Mirror the DB trigger so "Done today" updates instantly
      if (changes.status === 'complete' && task.status !== 'complete') optimistic.completed_at = new Date().toISOString()
      if (changes.status && changes.status !== 'complete') optimistic.completed_at = null
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, ...optimistic } : t)))

      const { error: updError } = await supabase.from('tasks').update(changes).eq('id', task.id)
      if (updError) {
        if (previous) setTasks((prev) => prev.map((t) => (t.id === task.id ? previous : t)))
        setActionError(`Couldn't save "${task.title}": ${friendlyError(updError.message)}`)
        return false
      }
      return true
    },
    [supabase]
  )

  const reorderTasks = useCallback(
    async (orders: { id: string; sort_order: number }[]) => {
      if (orders.length === 0) return true
      // Remember only the positions we change, so a failed save doesn't undo other edits made meanwhile
      const previousOrder = new Map(
        tasksRef.current.filter((t) => orders.some((o) => o.id === t.id)).map((t) => [t.id, t.sort_order ?? null])
      )
      const byId = new Map(orders.map((o) => [o.id, o.sort_order]))
      setTasks((prev) => prev.map((t) => (byId.has(t.id) ? { ...t, sort_order: byId.get(t.id)! } : t)))
      const { error: rpcError } = await supabase.rpc('set_task_sort_orders', {
        p_ids: orders.map((o) => o.id),
        p_orders: orders.map((o) => o.sort_order),
      })
      if (rpcError) {
        setTasks((prev) =>
          prev.map((t) => (previousOrder.has(t.id) ? { ...t, sort_order: previousOrder.get(t.id) ?? null } : t))
        )
        const missing = /set_task_sort_orders|sort_order/i.test(rpcError.message)
        setActionError(`Couldn't save the new order: ${missing ? SORT_MIGRATION_HINT : rpcError.message}`)
        return false
      }
      return true
    },
    [supabase]
  )

  const deleteTask = useCallback(
    async (task: Task) => {
      const removed = tasksRef.current.find((t) => t.id === task.id)
      setTasks((prev) => prev.filter((t) => t.id !== task.id))
      const { error: delError } = await supabase.from('tasks').delete().eq('id', task.id)
      if (delError) {
        // Put back only the deleted row, keeping any other changes made meanwhile
        if (removed) setTasks((prev) => (prev.some((t) => t.id === removed.id) ? prev : [removed, ...prev]))
        setActionError(`Couldn't delete "${task.title}": ${delError.message}`)
        return false
      }
      return true
    },
    [supabase]
  )

  const addComment = useCallback(
    async (task: Task, content: string) => {
      const { data, error: cError } = await supabase
        .from('task_activities')
        .insert({ task_id: task.id, user_id: task.user_id, activity_type: 'comment', content })
        .select()
        .single()
      if (cError) {
        setActionError(`Couldn't add note: ${cError.message}`)
        return false
      }
      if (data) setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, lastComment: data } : t)))
      return true
    },
    [supabase]
  )

  // Auto-dismiss action errors
  useEffect(() => {
    if (!actionError) return
    const t = setTimeout(() => setActionError(null), 6000)
    return () => clearTimeout(t)
  }, [actionError])

  const counts = useMemo<TaskCounts>(() => {
    let today = 0, todayOverdue = 0, todos = 0, todosOverdue = 0
    for (const t of tasks) {
      if (!isDueTodayOrOverdue(t, now)) continue
      const late = isOverdue(t, now)
      today++
      if (late) todayOverdue++
      if (isTodo(t)) {
        todos++
        if (late) todosOverdue++
      }
    }
    return { today, todayOverdue, todos, todosOverdue }
  }, [tasks, now])

  const value: TasksContextValue = {
    userId,
    tasks,
    projects,
    loading,
    error,
    needsMigration,
    counts,
    now,
    refresh,
    createTask,
    updateTask,
    deleteTask,
    addComment,
    reorderTasks,
    canReorder,
    actionError,
    clearActionError: () => setActionError(null),
  }

  return <TasksContext.Provider value={value}>{children}</TasksContext.Provider>
}
