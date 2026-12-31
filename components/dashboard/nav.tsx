'use client'

import { useState, useEffect } from 'react'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { CheckSquare, LogOut, Plus, User as UserIcon, Settings2, Menu, X, Sun, ListTodo, ListChecks, Users } from 'lucide-react'
import { useTasks } from './tasks-provider'
import { useLists } from './lists-provider'
import { ListNameDialog } from './list-name-dialog'
import { SortableList } from './sortable-list'
import { useOpenList, useOpenListId } from './use-open-list'
import { ProjectDialog } from './project-dialog'
import { UserProfileDialog } from './user-profile-dialog'
import { ManageProjectsDialog } from './manage-projects-dialog'
import type { User } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'

type Project = Database['public']['Tables']['projects']['Row']

export type DashboardView = 'today' | 'todos' | 'tasks' | 'lists'

interface DashboardNavProps {
  user: User
  selectedProjectId?: string | null
  view: DashboardView
}

function CountBadge({ count, overdue }: { count: number; overdue: number }) {
  if (count === 0) return null
  return (
    <span
      className={`ml-auto hidden sm:inline-flex min-w-[1.25rem] justify-center rounded-full px-1.5 text-[11px] font-semibold leading-5 ${
        overdue > 0 ? 'bg-red-100 text-red-700' : 'bg-slate-200 text-slate-700'
      }`}
      title={overdue > 0 ? `${overdue} overdue` : undefined}
    >
      {count}
    </span>
  )
}

export function DashboardNav({ user, selectedProjectId, view }: DashboardNavProps) {
  const { counts } = useTasks()
  const { lists, moveList, tickedCount, membersFor } = useLists()
  const selectedListId = useOpenListId()
  const openList = useOpenList()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const supabase = createClient()
  const [projects, setProjects] = useState<Project[]>([])
  const [showProjectDialog, setShowProjectDialog] = useState(false)
  const [showManageProjectsDialog, setShowManageProjectsDialog] = useState(false)
  const [showListDialog, setShowListDialog] = useState(false)
  const [showProfileDialog, setShowProfileDialog] = useState(false)
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)

  const fetchProjects = async () => {
    const { data } = await supabase
      .from('projects')
      .select('*')
      .eq('user_id', user.id)
      .order('name', { ascending: true })

    if (data) {
      setProjects(data)
    }
  }

  useEffect(() => {
    fetchProjects()

    // Subscribe to real-time changes
    const channel = supabase
      .channel('projects-changes')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'projects',
          filter: `user_id=eq.${user.id}`,
        },
        () => {
          fetchProjects()
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [user.id])

  const handleProjectSelect = (projectId: string | null) => {
    setIsMobileMenuOpen(false) // Close mobile menu on selection
    if (projectId === null) {
      // "All Tasks"
      router.push(`${pathname}?view=tasks`)
    } else {
      // Specific project - add project param
      router.push(`${pathname}?project=${projectId}`)
    }
  }

  const handleViewSelect = (next: 'today' | 'todos') => {
    setIsMobileMenuOpen(false)
    router.push(next === 'today' ? pathname : `${pathname}?view=todos`)
  }

  const handleListSelect = (listId: string | null) => {
    setIsMobileMenuOpen(false)
    if (view === 'lists') return openList(listId)
    router.push(listId ? `${pathname}?list=${listId}` : `${pathname}?view=lists`)
  }

  const handleSignOut = async () => {
    await supabase.auth.signOut()
    router.push('/login')
    router.refresh()
  }

  return (
    <>
      {/* Mobile Menu Toggle Button - Fixed position */}
      <button
        onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
        className="md:hidden fixed top-4 left-4 z-50 p-2 bg-white border border-slate-200 rounded-lg shadow-lg"
        aria-label="Toggle menu"
      >
        {isMobileMenuOpen ? (
          <X className="h-5 w-5 text-slate-700" />
        ) : (
          <Menu className="h-5 w-5 text-slate-700" />
        )}
      </button>

      {/* Overlay for mobile menu */}
      {isMobileMenuOpen && (
        <div
          className="md:hidden fixed inset-0 bg-black/50 z-30"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <div
        className={`
          fixed md:relative inset-y-0 left-0 z-40
          transform transition-transform duration-300 ease-in-out
          ${isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full'}
          md:translate-x-0
          w-20 sm:w-48 md:w-64
          bg-white border-r border-slate-200 flex flex-col
        `}
      >
      <div className="p-4 border-b border-slate-200">
        <div className="flex items-center space-x-2">
          <CheckSquare className="h-6 w-6 text-slate-700 flex-shrink-0" />
          <h1 className="text-lg font-semibold text-slate-900 hidden sm:block truncate">Task Tracker</h1>
        </div>
      </div>

      <div className="flex-1 p-2 sm:p-4 overflow-y-auto">
        <div className="space-y-2">
          <Button
            variant={view === 'today' ? 'secondary' : 'ghost'}
            className="relative w-full justify-center sm:justify-start px-2 sm:px-4"
            onClick={() => handleViewSelect('today')}
            title="Today"
          >
            <Sun className="h-4 w-4 sm:mr-2" />
            <span className="hidden sm:inline">Today</span>
            <CountBadge count={counts.today} overdue={counts.todayOverdue} />
            {counts.todayOverdue > 0 && <span className="sm:hidden absolute top-1 right-1 h-2 w-2 rounded-full bg-red-500" />}
          </Button>
          <Button
            variant={view === 'todos' ? 'secondary' : 'ghost'}
            className="relative w-full justify-center sm:justify-start px-2 sm:px-4"
            onClick={() => handleViewSelect('todos')}
            title="To-dos"
          >
            <ListTodo className="h-4 w-4 sm:mr-2" />
            <span className="hidden sm:inline">To-dos</span>
            <CountBadge count={counts.todos} overdue={counts.todosOverdue} />
          </Button>

          <div className="my-2 border-t border-slate-200" />

          <Button
            variant={view === 'tasks' && selectedProjectId === null ? 'secondary' : 'ghost'}
            className="w-full justify-center sm:justify-start px-2 sm:px-4"
            onClick={() => handleProjectSelect(null)}
            title="All Tasks"
          >
            <CheckSquare className="h-4 w-4 sm:mr-2" />
            <span className="hidden sm:inline">All Tasks</span>
          </Button>

          <div className="pt-2">
            <div className="flex flex-col sm:flex-row items-center justify-between px-2 mb-2 gap-1">
              <span className="text-xs sm:text-sm font-medium text-slate-500 hidden sm:block">My Projects</span>
              <div className="flex items-center gap-1 w-full justify-center sm:w-auto sm:justify-end">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-1 sm:px-2 text-xs"
                  onClick={() => setShowManageProjectsDialog(true)}
                  title="Manage Projects"
                >
                  <Settings2 className="h-3 w-3 sm:mr-1" />
                  <span className="hidden sm:inline">Manage</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 w-6 p-0"
                  onClick={() => setShowProjectDialog(true)}
                  title="New Project"
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </div>

            {projects.length === 0 ? (
              <div className="px-2 py-4 text-center">
                <p className="text-xs sm:text-sm text-slate-400 hidden sm:block">No projects yet</p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-2 text-xs sm:text-sm w-full"
                  onClick={() => setShowProjectDialog(true)}
                  title="Create your first project"
                >
                  <Plus className="h-4 w-4" />
                  <span className="hidden sm:inline ml-1">Create project</span>
                </Button>
              </div>
            ) : (
              projects.map((project) => (
                <Button
                  key={project.id}
                  variant={selectedProjectId === project.id ? 'secondary' : 'ghost'}
                  className="w-full justify-center sm:justify-start mb-1 px-1 sm:px-4"
                  onClick={() => handleProjectSelect(project.id)}
                  title={project.name}
                >
                  <div className="flex items-center space-x-2">
                    <div
                      className="rounded-full flex-shrink-0"
                      style={{
                        backgroundColor: project.color,
                        width: '12px',
                        height: '12px',
                        minWidth: '12px',
                        minHeight: '12px'
                      }}
                    />
                    <span className="truncate hidden sm:inline">{project.name}</span>
                  </div>
                </Button>
              ))
            )}
          </div>

          <div className="my-2 border-t border-slate-200" />

          {/* Phones: the sidebar is icons only, so one icon opens the page with all lists */}
          <Button
            variant={view === 'lists' ? 'secondary' : 'ghost'}
            className="w-full justify-center px-2 sm:hidden"
            onClick={() => handleListSelect(null)}
            title="Lists"
            aria-label="Lists"
          >
            <ListChecks className="h-4 w-4" />
          </Button>

          <div className="hidden sm:block">
            <div className="mb-2 flex items-center justify-between px-2">
              <button
                type="button"
                className="text-sm font-medium text-slate-500 hover:text-slate-900"
                onClick={() => handleListSelect(null)}
                title="See all lists"
              >
                Lists
              </button>
              <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => setShowListDialog(true)} title="New list" aria-label="New list">
                <Plus className="h-4 w-4" />
              </Button>
            </div>
            {lists.length === 0 ? (
              <p className="px-2 py-2 text-center text-sm text-slate-400">No lists yet</p>
            ) : (
              <SortableList
                items={lists}
                onMove={moveList}
                itemClassName="mb-1 rounded-md bg-white"
                renderItem={(list, dragHandle) => {
                  const shared = list.owner_id !== user.id || membersFor(list.id).length > 0
                  return (
                    <div className="flex items-center pl-1.5">
                      {dragHandle}
                      <Button
                        variant={selectedListId === list.id ? 'secondary' : 'ghost'}
                        className="min-w-0 flex-1 justify-start px-2"
                        onClick={() => handleListSelect(list.id)}
                        title={shared ? `${list.name} (shared)` : list.name}
                      >
                        <ListChecks className="h-4 w-4" />
                        <span className="truncate">{list.name}</span>
                        {shared && <Users className="text-slate-400" aria-label="Shared" />}
                        <CountBadge count={tickedCount(list.id)} overdue={0} />
                      </Button>
                    </div>
                  )
                }}
              />
            )}
          </div>
        </div>
      </div>

      <div className="p-2 sm:p-4 border-t border-slate-200">
        <div className="mb-3 px-2 hidden sm:block">
          <p className="text-sm text-slate-500">Signed in as</p>
          <p className="text-sm font-medium text-slate-900 truncate">{user.email}</p>
        </div>
        <div className="space-y-2">
          <Button
            variant="ghost"
            className="w-full justify-center sm:justify-start px-2"
            onClick={() => setShowProfileDialog(true)}
            title="Account Settings"
          >
            <UserIcon className="h-4 w-4 sm:mr-2" />
            <span className="hidden sm:inline">Account Settings</span>
          </Button>
          <Button
            variant="outline"
            className="w-full justify-center sm:justify-start px-2"
            onClick={handleSignOut}
            title="Sign out"
          >
            <LogOut className="h-4 w-4 sm:mr-2" />
            <span className="hidden sm:inline">Sign out</span>
          </Button>
        </div>
      </div>

      <ProjectDialog
        open={showProjectDialog}
        onOpenChange={setShowProjectDialog}
        onProjectCreated={fetchProjects}
        userId={user.id}
      />

      <ManageProjectsDialog
        open={showManageProjectsDialog}
        onOpenChange={setShowManageProjectsDialog}
        userId={user.id}
        onProjectsChanged={fetchProjects}
      />

      <ListNameDialog open={showListDialog} onOpenChange={setShowListDialog} />

      <UserProfileDialog
        open={showProfileDialog}
        onOpenChange={setShowProfileDialog}
        user={user}
      />
      </div>
    </>
  )
}
