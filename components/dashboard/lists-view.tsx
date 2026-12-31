'use client'

import { useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Check, ChevronRight, LogOut, MoreHorizontal, Pencil, Plus, Square, Trash2, UserPlus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { ListNameDialog } from './list-name-dialog'
import { ListShareDialog } from './list-share-dialog'
import { usePreference } from './preferences-provider'
import { SortableList } from './sortable-list'
import { useLists, type List, type ListItem } from './lists-provider'

/** The Lists page: every list, or one open list. */
export function ListsView({ listId }: { listId: string | null }) {
  const { lists, loading, error, refresh } = useLists()

  if (loading) return <div className="flex h-full items-center justify-center text-slate-500">Loading…</div>
  if (error && lists.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-sm text-red-600">{error}</p>
        <button className="text-sm underline" onClick={() => refresh()}>
          Retry
        </button>
      </div>
    )
  }

  const list = lists.find((l) => l.id === listId)
  return (
    <div className="relative flex h-full flex-col">
      {listId === null ? <AllLists /> : list ? <OpenList key={list.id} list={list} /> : <MissingList />}
      <NoticeBar />
    </div>
  )
}

function MissingList() {
  const router = useRouter()
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="text-sm text-slate-500">This list was deleted or is no longer shared with you.</p>
      <Button variant="outline" onClick={() => router.push('/dashboard?view=lists')}>
        See all lists
      </Button>
    </div>
  )
}

function NoticeBar() {
  const { notice, showNotice } = useLists()
  if (!notice) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-3">
      <div role="status" className="pointer-events-auto flex max-w-full items-center gap-2 rounded-lg bg-slate-900 py-1.5 pl-4 pr-1.5 text-sm text-white shadow-lg">
        <span className="min-w-0 break-words">{notice.text}</span>
        {notice.undo && (
          <button type="button" onClick={notice.undo} className="rounded px-2 py-1.5 font-semibold underline-offset-2 hover:underline">
            Undo
          </button>
        )}
        <button type="button" onClick={() => showNotice(null)} aria-label="Dismiss" className="rounded p-2 text-slate-300 hover:text-white">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// All lists (the way in on phones, where the sidebar only shows icons)
// ---------------------------------------------------------------------------

function AllLists() {
  const router = useRouter()
  const { lists, itemsFor, tickedCount } = useLists()
  const [creating, setCreating] = useState(false)

  return (
    <>
      <div className="flex items-center justify-between border-b border-slate-200 bg-white p-2 pl-16 sm:p-4 sm:pl-16 md:pl-4">
        <h2 className="text-lg font-semibold text-slate-900 sm:text-2xl">Lists</h2>
        <Button onClick={() => setCreating(true)}>
          <Plus /> New list
        </Button>
      </div>
      <div className="flex-1 overflow-y-auto p-2 pb-20 sm:p-4 sm:pb-20">
        {lists.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-500">No lists yet. Create one for groceries, house jobs or anything else.</p>
        ) : (
          <ul className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            {lists.map((list) => (
              <li key={list.id} className="border-b border-slate-100 last:border-b-0">
                <button
                  type="button"
                  onClick={() => router.push(`/dashboard?list=${list.id}`)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-slate-900">{list.name}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {tickedCount(list.id)} ticked of {itemsFor(list.id).length}
                      <SharedLabel list={list} prefix=" · " />
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 flex-shrink-0 text-slate-400" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ListNameDialog open={creating} onOpenChange={setCreating} />
    </>
  )
}

function SharedLabel({ list, prefix }: { list: List; prefix: string }) {
  const { userId, membersFor } = useLists()
  if (list.owner_id !== userId) return <>{`${prefix}Shared by ${list.owner_email}`}</>
  const people = membersFor(list.id)
  if (people.length === 0) return null
  return <>{`${prefix}Shared with ${people.length === 1 ? people[0].email : `${people.length} people`}`}</>
}

// ---------------------------------------------------------------------------
// One open list
// ---------------------------------------------------------------------------

function OpenList({ list }: { list: List }) {
  const router = useRouter()
  const { userId, itemsFor, tickedCount, moveItem, deleteList, removeMember, untickAll } = useLists()
  const [sharing, setSharing] = useState(false)
  const [renaming, setRenaming] = useState(false)

  // Lists showing only ticked items, saved to the user's account
  const [filteredIds, setFilteredIds] = usePreference<string[]>('listsTickedOnly', (raw) =>
    Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []
  )
  const tickedOnly = filteredIds.includes(list.id)
  const setTickedOnly = (on: boolean) => {
    const others = filteredIds.filter((id) => id !== list.id)
    setFilteredIds(on ? [...others, list.id] : others)
  }

  const isOwner = list.owner_id === userId
  const items = itemsFor(list.id)
  const ticked = tickedCount(list.id)
  const visible = tickedOnly ? items.filter((i) => i.checked) : items

  const remove = async () => {
    const question = isOwner
      ? `Delete "${list.name}" and its ${items.length} item${items.length === 1 ? '' : 's'}? This can't be undone.`
      : `Leave "${list.name}"? You'll need a new invite to get it back.`
    if (!window.confirm(question)) return
    const ok = isOwner ? await deleteList(list) : await removeMember(list.id, userId)
    if (ok) router.push('/dashboard?view=lists')
  }

  return (
    <>
      <div className="border-b border-slate-200 bg-white p-2 pl-16 sm:p-4 sm:pl-16 md:pl-4">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-semibold text-slate-900 sm:text-2xl">{list.name}</h2>
            <p className="mt-0.5 truncate text-xs text-slate-500">
              {ticked} ticked of {items.length}
              <SharedLabel list={list} prefix=" · " />
            </p>
          </div>
          {isOwner && (
            <Button variant="outline" onClick={() => setSharing(true)}>
              <UserPlus /> Share
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="List options" title="List options">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem disabled={ticked === 0} onSelect={() => void untickAll(list.id)}>
                <Square className="mr-2 h-4 w-4" /> Untick all
              </DropdownMenuItem>
              {isOwner && (
                <DropdownMenuItem onSelect={() => setRenaming(true)}>
                  <Pencil className="mr-2 h-4 w-4" /> Rename
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void remove()} className="text-red-600 focus:text-red-600">
                {isOwner ? <Trash2 className="mr-2 h-4 w-4" /> : <LogOut className="mr-2 h-4 w-4" />}
                {isOwner ? 'Delete list' : 'Leave list'}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="-ml-14 mt-3 md:ml-0">
          <AddItem listId={list.id} />
          <div className="mt-2 flex gap-1.5">
            <FilterPill active={!tickedOnly} onClick={() => setTickedOnly(false)}>
              All <span className="opacity-70">{items.length}</span>
            </FilterPill>
            <FilterPill active={tickedOnly} onClick={() => setTickedOnly(true)}>
              Ticked only <span className="opacity-70">{ticked}</span>
            </FilterPill>
          </div>
        </div>
      </div>

      {/* Bottom padding keeps the last item clear of the Undo bar */}
      <div className="flex-1 overflow-y-auto p-2 pb-20 sm:p-4 sm:pb-20">
        {visible.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-500">
            {items.length === 0 ? 'Nothing here yet. Add an item above, or paste a whole list from Notes.' : 'Nothing is ticked.'}
          </p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            {tickedOnly ? (
              visible.map((item) => (
                <div key={item.id} className="border-b border-slate-100 last:border-b-0">
                  <ItemRow item={item} hidesWhenUnticked />
                </div>
              ))
            ) : (
              <SortableList
                items={visible}
                onMove={(from, to) => void moveItem(list.id, from, to)}
                renderItem={(item, handle) => <ItemRow item={item} dragHandle={handle} />}
              />
            )}
          </div>
        )}
      </div>

      {isOwner && <ListShareDialog open={sharing} onOpenChange={setSharing} list={list} />}
      {isOwner && <ListNameDialog open={renaming} onOpenChange={setRenaming} list={list} />}
    </>
  )
}

function FilterPill({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'whitespace-nowrap rounded-full border px-3 py-1.5 text-xs transition-colors',
        active ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
      )}
    >
      {children}
    </button>
  )
}

/** Turns pasted text into items: one per line, without bullets or checkbox marks. */
function splitLines(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•◦‣–]\s+)?(?:\[[ xX✓]?\]\s*|[☐☑☒✓✔○◯●]\s*)?/, '').trim())
    .filter(Boolean)
}

function AddItem({ listId }: { listId: string }) {
  const { addItems } = useLists()
  const [text, setText] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const value = text.trim()
    if (!value) return
    setText('') // ready for the next item straight away
    const ok = await addItems(listId, [value])
    // Give the text back if it couldn't be saved, unless they're already typing
    if (!ok) setText((current) => current || value)
  }

  return (
    <form onSubmit={submit} className="flex gap-2">
      <div className="relative flex-1">
        <Plus className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const lines = splitLines(e.clipboardData.getData('text'))
            if (lines.length < 2) return
            e.preventDefault()
            void addItems(listId, lines)
          }}
          placeholder="Add an item…"
          maxLength={500}
          enterKeyHint="done"
          className="h-10 pl-9 text-base sm:text-sm"
          aria-label="New item"
        />
      </div>
      <Button type="submit" className="h-10" disabled={!text.trim()}>
        Add
      </Button>
    </form>
  )
}

function ItemRow({
  item,
  dragHandle,
  hidesWhenUnticked = false,
}: {
  item: ListItem
  dragHandle?: ReactNode
  /** In "Ticked only" a stray tap makes the item vanish, so offer Undo. */
  hidesWhenUnticked?: boolean
}) {
  const { updateItem, deleteItem, showNotice } = useLists()
  const [draft, setDraft] = useState<string | null>(null)
  const cancelled = useRef(false)

  const toggle = () => {
    void updateItem(item, { checked: !item.checked })
    if (hidesWhenUnticked && item.checked) {
      showNotice({
        text: `Unticked "${item.text}".`,
        undo: () => {
          showNotice(null)
          void updateItem(item, { checked: true })
        },
      })
    }
  }

  const finishEdit = () => {
    const next = draft?.trim()
    const keep = !cancelled.current
    cancelled.current = false
    setDraft(null)
    if (keep && next && next !== item.text) void updateItem(item, { text: next })
  }

  return (
    <div className="flex items-center pl-3 pr-1 hover:bg-slate-50">
      {dragHandle}
      <button
        type="button"
        role="checkbox"
        aria-checked={item.checked}
        aria-label={item.text}
        onClick={toggle}
        className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
      >
        <span
          className={cn(
            'flex h-5 w-5 items-center justify-center rounded border-2',
            item.checked ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white'
          )}
        >
          {item.checked && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
        </span>
      </button>
      {draft === null ? (
        <button
          type="button"
          onClick={() => setDraft(item.text)}
          title="Edit"
          className={cn(
            'min-w-0 flex-1 break-words py-2.5 text-left text-base sm:text-sm',
            item.checked ? 'font-medium text-slate-900' : 'text-slate-500'
          )}
        >
          {item.text}
        </button>
      ) : (
        <Input
          autoFocus
          value={draft}
          maxLength={500}
          aria-label="Edit item"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={finishEdit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              cancelled.current = true
              e.currentTarget.blur() // closes through finishEdit, without saving
            }
          }}
          className="h-9 flex-1 text-base sm:text-sm"
        />
      )}
      <button
        type="button"
        onClick={() => void deleteItem(item)}
        aria-label={`Delete ${item.text}`}
        title="Delete"
        className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded text-slate-400 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  )
}
