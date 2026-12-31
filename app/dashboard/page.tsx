import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { DashboardNav, type DashboardView } from '@/components/dashboard/nav'
import { TaskList } from '@/components/dashboard/task-list'
import { TodayView } from '@/components/dashboard/today-view'
import { TodosView } from '@/components/dashboard/todos-view'
import { ListsView } from '@/components/dashboard/lists-view'
import { ListsProvider } from '@/components/dashboard/lists-provider'
import { TasksProvider } from '@/components/dashboard/tasks-provider'
import { PreferencesProvider } from '@/components/dashboard/preferences-provider'
import { NotificationBanner } from '@/components/dashboard/notification-banner'
import { DocumentTitle } from '@/components/dashboard/document-title'

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string; view?: string; list?: string }>
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const resolvedParams = await searchParams
  const projectId = resolvedParams.project || null
  const listId = projectId ? null : resolvedParams.list || null
  // A project link always shows the task list; otherwise default to Today
  const view: DashboardView = projectId
    ? 'tasks'
    : listId || resolvedParams.view === 'lists'
    ? 'lists'
    : resolvedParams.view === 'tasks' || resolvedParams.view === 'todos'
    ? resolvedParams.view
    : 'today'

  return (
    <PreferencesProvider userId={user.id}>
    <TasksProvider userId={user.id}>
    <ListsProvider userId={user.id}>
      <DocumentTitle view={view} listId={listId} />
      <div className="flex flex-col h-screen bg-slate-50">
        <NotificationBanner />
        <div className="flex flex-1 overflow-hidden relative">
          <DashboardNav user={user} selectedProjectId={projectId} selectedListId={listId} view={view} />
          <main className="flex-1 overflow-hidden w-full md:w-auto">
            {view === 'today' && <TodayView />}
            {view === 'todos' && <TodosView />}
            {view === 'lists' && <ListsView listId={listId} />}
            {view === 'tasks' && <TaskList userId={user.id} projectId={projectId} />}
          </main>
        </div>
      </div>
    </ListsProvider>
    </TasksProvider>
    </PreferencesProvider>
  )
}
