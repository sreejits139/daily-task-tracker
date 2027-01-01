'use client'

import { useRef, useState, type ReactNode } from 'react'
import { Check, ChevronLeft, ChevronRight, CloudOff, Heading, History, LogOut, MoreHorizontal, Pencil, Plus, Search, Square, Trash2, UserPlus, X } from 'lucide-react'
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
import { byPosition, searchItems, withHeadings } from '@/lib/list-changes'
import { ADD_ITEM_ID, AddListItem } from './add-list-item'
import { ListNameDialog } from './list-name-dialog'
import { ListShareDialog } from './list-share-dialog'
import { usePreference } from './preferences-provider'
import { RecentlyDeletedDialog } from './recently-deleted-dialog'
import { SectionDialog } from './section-dialog'
import { SortableList } from './sortable-list'
import { useOpenList, useOpenListId } from './use-open-list'
import { useLists, type List, type ListItem } from './lists-provider'

/** The Lists page: every list, or one open list. */
export function ListsView() {
  const { lists, loading, error, refresh } = useLists()
  const listId = useOpenListId()
  // A list deleted or left here: go back quietly instead of saying it is gone
  const [closedId, setClosedId] = useState<string | null>(null)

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
      {list ? (
        <OpenList key={list.id} list={list} onClosed={() => setClosedId(list.id)} />
      ) : listId === null || listId === closedId ? (
        <AllLists />
      ) : (
        <MissingList />
      )}
      <NoticeBar />
    </div>
  )
}

function MissingList() {
  const openList = useOpenList()
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="text-sm text-slate-500">This list was deleted or is no longer shared with you.</p>
      <Button variant="outline" onClick={() => openList(null)}>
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

/** Shown while changes can't be saved, or the lists can't be reloaded. */
function ConnectionBar() {
  const { waitingCount, error, refresh } = useLists()
  if (waitingCount === 0 && !error) return null
  return (
    <div role="status" className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 sm:px-4">
      <CloudOff className="h-4 w-4 flex-shrink-0" />
      {waitingCount > 0 ? (
        <span>
          {waitingCount === 1
            ? "1 change not saved yet. It will save when you're back online."
            : `${waitingCount} changes not saved yet. They will save when you're back online.`}
        </span>
      ) : (
        <>
          <span className="flex-1">This may be out of date. {error}</span>
          <button type="button" onClick={() => void refresh()} className="rounded px-1 py-0.5 font-semibold underline-offset-2 hover:underline">
            Retry
          </button>
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// All lists (the way in on phones, where the sidebar only shows icons)
// ---------------------------------------------------------------------------

function AllLists() {
  const openList = useOpenList()
  const { lists, moveList, itemCount, tickedCount } = useLists()
  const [creating, setCreating] = useState(false)
  const [showingDeleted, setShowingDeleted] = useState(false)

  return (
    <>
      <div className="flex items-center justify-between border-b border-slate-200 bg-white p-2 pl-16 sm:p-4 sm:pl-16 md:pl-4">
        <h2 className="text-lg font-semibold text-slate-900 sm:text-2xl">Lists</h2>
        <Button onClick={() => setCreating(true)}>
          <Plus /> New list
        </Button>
      </div>
      <ConnectionBar />
      <div className="flex-1 overflow-y-auto p-2 pb-20 sm:p-4 sm:pb-20">
        {lists.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-500">No lists yet. Create one for groceries, house jobs or anything else.</p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <SortableList
              items={lists}
              onMove={moveList}
              renderItem={(list, dragHandle) => (
                <div className="flex items-center pl-3 hover:bg-slate-50">
                  {dragHandle}
                  <button
                    type="button"
                    onClick={() => openList(list.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-2 pr-4 text-left"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-slate-900">{list.name}</span>
                      <span className="block truncate text-xs text-slate-500">
                        {tickedCount(list.id)} ticked of {itemCount(list.id)}
                        <SharedLabel list={list} prefix=" · " />
                      </span>
                    </span>
                    <ChevronRight className="h-4 w-4 flex-shrink-0 text-slate-400" />
                  </button>
                </div>
              )}
            />
          </div>
        )}
        <div className="mt-3 text-center">
          <Button variant="ghost" size="sm" className="text-slate-500" onClick={() => setShowingDeleted(true)}>
            <History /> Recently deleted
          </Button>
        </div>
      </div>
      <ListNameDialog open={creating} onOpenChange={setCreating} />
      <RecentlyDeletedDialog open={showingDeleted} onOpenChange={setShowingDeleted} />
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

function OpenList({ list, onClosed }: { list: List; onClosed: () => void }) {
  const openList = useOpenList()
  const { userId, itemsFor, itemCount, tickedCount, moveItem, editItem, deleteList, removeMember, untickAll } = useLists()
  const [sharing, setSharing] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [namingSection, setNamingSection] = useState(false)
  const [showingDeleted, setShowingDeleted] = useState(false)
  const [sectionId, setSectionId] = useState<string | null>(null) // where new items go
  // The item being edited, as it was when editing started
  const [editing, setEditing] = useState<ListItem | null>(null)
  const [search, setSearch] = useState('')
  const [searchTickedOnly, setSearchTickedOnly] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  // Lists showing only ticked items, saved to the user's account
  const [filteredIds, setFilteredIds] = usePreference<string[]>('listsTickedOnly', (raw) =>
    Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []
  )
  const items = itemsFor(list.id)
  const searching = search.trim() !== '' && items.length > 0
  // A search starts with all items, even in "Ticked only", so anything can be
  // found and ticked. Narrowing it lasts for that search and isn't saved.
  const tickedOnly = searching ? searchTickedOnly : filteredIds.includes(list.id)
  const setTickedOnly = (on: boolean) => {
    if (searching) return setSearchTickedOnly(on)
    const others = filteredIds.filter((id) => id !== list.id)
    setFilteredIds(on ? [...others, list.id] : others)
  }

  const changeSearch = (text: string) => {
    setSearch(text)
    if (!text.trim()) setSearchTickedOnly(false)
  }

  const isOwner = list.owner_id === userId
  const total = itemCount(list.id)
  const ticked = tickedCount(list.id)
  const section = items.find((i) => i.id === sectionId && i.is_heading) ?? null
  // Someone else may delete an item while it is being edited: keep its row, so
  // the typing isn't lost. Saving puts it back.
  const rows = editing && !items.some((i) => i.id === editing.id) ? [...items, editing].sort(byPosition) : items
  const found = searching ? searchItems(rows, search, editing?.id) : rows
  const visible = tickedOnly ? withHeadings(found, (i) => i.checked || i.id === editing?.id) : found

  const finishEdit = (text: string | null) => {
    if (editing && text && text !== editing.text) editItem(editing, text)
    setEditing(null)
  }

  // Brings a new or picked item into view, once it is on the page. Not
  // scrollIntoView: that can also shift the whole page on iPhones.
  const reveal = (itemId: string) =>
    requestAnimationFrame(() => {
      const box = scrollRef.current
      const row = box?.querySelector(`[data-item-id="${itemId}"]`)
      if (!box || !row) return
      const { top, bottom } = row.getBoundingClientRect()
      const view = box.getBoundingClientRect()
      if (top < view.top || bottom > view.top + view.height / 2) box.scrollTop += top - view.top - 60
    })

  // A new item may not match the search, so show the whole list again
  const showAdded = (itemId: string) => {
    changeSearch('')
    reveal(itemId)
  }

  const remove = async () => {
    const question = isOwner
      ? `Delete "${list.name}" and its ${total} item${total === 1 ? '' : 's'}? You can get it back from Recently deleted for 30 days.`
      : `Leave "${list.name}"? You'll need a new invite to get it back.`
    if (!window.confirm(question)) return
    const ok = isOwner ? await deleteList(list) : await removeMember(list.id, userId)
    if (!ok) return
    onClosed()
    openList(null)
  }

  const renderRow = (item: ListItem, dragHandle?: ReactNode) => {
    const edit = {
      editing: editing?.id === item.id,
      onEdit: () => setEditing(item),
      onEditEnd: finishEdit,
    }
    return item.is_heading ? (
      <SectionRow
        item={item}
        dragHandle={dragHandle}
        {...edit}
        onAddTo={() => {
          setSectionId(item.id)
          document.getElementById(ADD_ITEM_ID)?.focus()
        }}
      />
    ) : (
      <ItemRow item={item} dragHandle={dragHandle} {...edit} hidesWhenUnticked={tickedOnly} />
    )
  }

  return (
    <>
      <div className="border-b border-slate-200 bg-white p-2 pl-16 sm:p-4 sm:pl-16 md:pl-4">
        <div className="flex items-start gap-2">
          {/* Wider screens have the lists in the sidebar */}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => openList(null)}
            aria-label="Back to all lists"
            className="-mr-1 h-10 w-8 flex-shrink-0 md:hidden"
          >
            <ChevronLeft className="!h-6 !w-6" />
          </Button>
          <div className="min-w-0 flex-1">
            <ListTitle list={list} canRename={isOwner} />
            <p className="mt-0.5 truncate text-xs text-slate-500">
              {ticked} ticked of {total}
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
              <DropdownMenuItem onSelect={() => setNamingSection(true)}>
                <Heading className="mr-2 h-4 w-4" /> Add section
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setShowingDeleted(true)}>
                <History className="mr-2 h-4 w-4" /> Recently deleted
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
          <AddListItem listId={list.id} section={section} onLeaveSection={() => setSectionId(null)} onAdded={showAdded} />
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {items.length > 0 && <SearchBox value={search} onChange={changeSearch} />}
            <FilterPill active={!tickedOnly} onClick={() => setTickedOnly(false)}>
              All <span className="opacity-70">{total}</span>
            </FilterPill>
            <FilterPill active={tickedOnly} onClick={() => setTickedOnly(true)}>
              Ticked only <span className="opacity-70">{ticked}</span>
            </FilterPill>
          </div>
        </div>
      </div>

      <ConnectionBar />
      {/* Bottom padding keeps the last item clear of the Undo bar */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-2 pb-20 sm:p-4 sm:pb-20">
        {visible.length === 0 && searching ? (
          <div className="py-12 text-center text-sm text-slate-500">
            <p className="break-words">
              {tickedOnly ? 'No ticked items match' : 'Nothing matches'} “{search.trim()}”.
            </p>
            {tickedOnly && found.length > 0 && (
              <Button variant="outline" size="sm" className="mt-3" onClick={() => setTickedOnly(false)}>
                Search all items
              </Button>
            )}
          </div>
        ) : visible.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-500">
            {items.length === 0 ? 'Nothing here yet. Add an item above, or paste a whole list from Notes.' : 'Nothing is ticked.'}
          </p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            {/* No dragging while some items are hidden */}
            {tickedOnly || searching ? (
              visible.map((item) => (
                <div key={item.id} className="border-b border-slate-100 last:border-b-0">
                  {renderRow(item)}
                </div>
              ))
            ) : (
              <SortableList
                items={visible}
                onMove={(from, to) => moveItem(list.id, visible[from].id, visible[to].id)}
                renderItem={renderRow}
              />
            )}
          </div>
        )}
      </div>

      <SectionDialog
        open={namingSection}
        onOpenChange={setNamingSection}
        listId={list.id}
        onAdded={(id) => {
          setSectionId(id)
          showAdded(id)
        }}
      />
      <RecentlyDeletedDialog open={showingDeleted} onOpenChange={setShowingDeleted} list={list} />
      {isOwner && <ListShareDialog open={sharing} onOpenChange={setSharing} list={list} />}
      {isOwner && <ListNameDialog open={renaming} onOpenChange={setRenaming} list={list} />}
    </>
  )
}

/** The list's name. The owner can click it to rename the list: Enter saves, Escape cancels. */
function ListTitle({ list, canRename }: { list: List; canRename: boolean }) {
  const { renameList, showNotice } = useLists()
  const [draft, setDraft] = useState<string | null>(null) // null when not editing
  const [saving, setSaving] = useState<string | null>(null) // new name, shown while it saves
  const cancelled = useRef(false)

  const finish = async () => {
    const name = draft?.trim()
    const keep = !cancelled.current
    cancelled.current = false
    setDraft(null)
    if (!keep || !name || name === list.name) return
    setSaving(name)
    const failed = await renameList(list, name)
    setSaving(null)
    if (failed) showNotice({ text: `Name not saved: ${failed}` })
  }

  if (draft !== null) {
    return (
      <Input
        autoFocus
        value={draft}
        maxLength={100}
        aria-label="List name"
        enterKeyHint="done"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void finish()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            cancelled.current = true
            e.currentTarget.blur() // closes through finish, without saving
          }
        }}
        className="h-8 px-2 text-lg font-semibold text-slate-900 md:text-lg"
      />
    )
  }

  const name = saving ?? list.name
  return (
    <h2 className="text-lg font-semibold text-slate-900 sm:text-2xl">
      {canRename ? (
        <button
          type="button"
          onClick={() => setDraft(list.name)}
          disabled={saving !== null}
          title="Rename list"
          className="-mx-1 block max-w-full truncate rounded px-1 text-left hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
        >
          {name}
        </button>
      ) : (
        <span className="block truncate">{name}</span>
      )}
    </h2>
  )
}

/** Finds items in the open list. Escape or the X clears it. */
function SearchBox({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <div className="relative w-full sm:mr-1.5 sm:w-auto sm:flex-1">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <Input
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onChange('')
          if (e.key === 'Enter') e.currentTarget.blur() // closes the phone keyboard
        }}
        placeholder="Search this list…"
        aria-label="Search this list"
        enterKeyHint="search"
        autoComplete="off"
        className="h-10 pl-9 pr-10 text-base sm:text-sm"
      />
      {value && (
        <button
          type="button"
          onClick={() => {
            onChange('')
            inputRef.current?.focus()
          }}
          aria-label="Clear search"
          className="absolute right-0 top-0 flex h-10 w-10 items-center justify-center rounded text-slate-400 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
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

interface EditProps {
  editing: boolean
  onEdit: () => void
  /** The new text, or null when cancelled. */
  onEditEnd: (text: string | null) => void
}

function EditBox({ item, onEditEnd }: { item: ListItem; onEditEnd: EditProps['onEditEnd'] }) {
  const [draft, setDraft] = useState(item.text)
  const cancelled = useRef(false)
  return (
    <Input
      autoFocus
      value={draft}
      maxLength={500}
      aria-label={item.is_heading ? 'Edit section name' : 'Edit item'}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onEditEnd(cancelled.current ? null : draft.trim())}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          cancelled.current = true
          e.currentTarget.blur() // closes through onBlur, without saving
        }
      }}
      className="h-9 flex-1 text-base sm:text-sm"
    />
  )
}

function DeleteButton({ item }: { item: ListItem }) {
  const { deleteItem } = useLists()
  return (
    <button
      type="button"
      onClick={() => deleteItem(item)}
      aria-label={`Delete ${item.is_heading ? 'section ' : ''}${item.text}`}
      title="Delete"
      className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded text-slate-400 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
    >
      <Trash2 className="h-4 w-4" />
    </button>
  )
}

function SectionRow({
  item,
  dragHandle,
  editing,
  onEdit,
  onEditEnd,
  onAddTo,
}: { item: ListItem; dragHandle?: ReactNode; onAddTo: () => void } & EditProps) {
  return (
    <div data-item-id={item.id} className="flex items-center bg-slate-100 pl-3 pr-1">
      {dragHandle}
      {editing ? (
        <EditBox item={item} onEditEnd={onEditEnd} />
      ) : (
        <h3 className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onEdit}
            title="Rename section"
            className="block w-full break-words py-2.5 pl-1 text-left text-sm font-semibold text-slate-700"
          >
            {item.text}
          </button>
        </h3>
      )}
      <button
        type="button"
        onClick={onAddTo}
        aria-label={`Add items to ${item.text}`}
        title="Add items to this section"
        className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded text-slate-500 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
      >
        <Plus className="h-4 w-4" />
      </button>
      <DeleteButton item={item} />
    </div>
  )
}

function ItemRow({
  item,
  dragHandle,
  editing,
  onEdit,
  onEditEnd,
  hidesWhenUnticked,
}: {
  item: ListItem
  dragHandle?: ReactNode
  /** In "Ticked only" a stray tap makes the item vanish, so offer Undo. */
  hidesWhenUnticked: boolean
} & EditProps) {
  const { setItemsChecked, showNotice } = useLists()

  const toggle = () => {
    setItemsChecked([item.id], !item.checked)
    if (hidesWhenUnticked && item.checked) {
      showNotice({
        text: `Unticked "${item.text}".`,
        undo: () => {
          showNotice(null)
          setItemsChecked([item.id], true)
        },
      })
    }
  }

  return (
    <div data-item-id={item.id} className="flex items-center pl-3 pr-1 hover:bg-slate-50">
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
      {editing ? (
        <EditBox item={item} onEditEnd={onEditEnd} />
      ) : (
        <button
          type="button"
          onClick={onEdit}
          title="Edit"
          className={cn(
            'min-w-0 flex-1 break-words py-2.5 text-left text-base sm:text-sm',
            item.checked ? 'font-medium text-slate-900' : 'text-slate-500'
          )}
        >
          {item.text}
        </button>
      )}
      <DeleteButton item={item} />
    </div>
  )
}
