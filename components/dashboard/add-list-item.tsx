'use client'

import { useId, useRef, useState } from 'react'
import { Check, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { suggestItems, type ListItem } from '@/lib/list-changes'
import { useLists } from './lists-provider'

/** The text box's id, for the + button of a section. Only one list is open at a time. */
export const ADD_ITEM_ID = 'add-list-item'

/** Turns pasted text into items: one per line, without bullets or checkbox marks. */
function splitLines(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•◦‣–]\s+)?(?:\[[ xX✓]?\]\s*|[☐☑☒✓✔○◯●]\s*)?/, '').trim())
    .filter(Boolean)
}

/** The "Add an item" box. While typing it suggests items already on the list, to tick instead of adding twice. */
export function AddListItem({
  listId,
  section,
  onLeaveSection,
  onAdded,
}: {
  listId: string
  /** New items go into this section; null for the top of the list. */
  section: ListItem | null
  onLeaveSection: () => void
  onAdded: (itemId: string) => void
}) {
  const { itemsFor, addItems, setItemsChecked, showNotice } = useLists()
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1) // suggestion picked with the arrow keys
  const inputRef = useRef<HTMLInputElement>(null)
  const menuId = useId()

  const suggestions = open ? suggestItems(itemsFor(listId), text) : []

  const reset = () => {
    setText('') // ready for the next item straight away
    setActive(-1)
  }

  const add = (texts: string[]) => {
    const id = addItems(listId, texts, section?.id ?? null)
    if (id) onAdded(id)
  }

  const pick = (item: ListItem) => {
    if (!item.checked) setItemsChecked([item.id], true)
    showNotice({ text: `"${item.text}" is ${item.checked ? 'already' : 'now'} ticked.` })
    reset()
    onAdded(item.id)
    inputRef.current?.focus()
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const chosen = suggestions[active]
    if (chosen) return pick(chosen)
    if (!text.trim()) return
    add([text])
    reset()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (suggestions.length === 0) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      // -1 is the text box itself, so Enter adds what was typed
      const count = suggestions.length + 1
      setActive((now) => ((now + 1 + (e.key === 'ArrowDown' ? 1 : count - 1)) % count) - 1)
    } else if (e.key === 'Escape') {
      setOpen(false)
      setActive(-1)
    }
  }

  return (
    <div>
      {section && (
        <div className="mb-1.5 flex items-center gap-1 text-xs text-slate-600">
          <span className="min-w-0 truncate">
            Adding to <strong className="font-semibold text-slate-900">{section.text}</strong>
          </span>
          <button
            type="button"
            onClick={onLeaveSection}
            aria-label="Stop adding to this section"
            className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      <form onSubmit={submit} className="flex gap-2">
        <div className="relative flex-1">
          <Plus className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            id={ADD_ITEM_ID}
            ref={inputRef}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setOpen(true)
              setActive(-1)
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={onKeyDown}
            onPaste={(e) => {
              const lines = splitLines(e.clipboardData.getData('text'))
              if (lines.length < 2) return
              e.preventDefault()
              add(lines)
            }}
            placeholder="Add an item…"
            maxLength={500}
            enterKeyHint="done"
            autoComplete="off"
            role="combobox"
            aria-label="New item"
            aria-autocomplete="list"
            aria-expanded={suggestions.length > 0}
            aria-controls={menuId}
            aria-activedescendant={active >= 0 ? `${menuId}-${active}` : undefined}
            className="h-10 pl-9 text-base sm:text-sm"
          />
          {suggestions.length > 0 && (
            <ul
              id={menuId}
              role="listbox"
              aria-label="Already on this list"
              // Keeps the text box focused, so the phone keyboard stays open
              onMouseDown={(e) => e.preventDefault()}
              className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-md border border-slate-200 bg-white py-1 shadow-lg"
            >
              {suggestions.map((item, n) => (
                <li
                  key={item.id}
                  id={`${menuId}-${n}`}
                  role="option"
                  aria-selected={n === active}
                  onClick={() => pick(item)}
                  className={cn('flex cursor-pointer items-center gap-2 px-3 py-2.5 text-sm hover:bg-slate-50', n === active && 'bg-slate-100')}
                >
                  <span
                    className={cn(
                      'flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-sm border-2',
                      item.checked ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300'
                    )}
                  >
                    {item.checked && <Check className="h-3 w-3" strokeWidth={3} />}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-slate-900">{item.text}</span>
                  <span className="flex-shrink-0 text-xs text-slate-400">{item.checked ? 'Already ticked' : 'Tick'}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <Button type="submit" className="h-10" disabled={!text.trim()}>
          Add
        </Button>
      </form>
    </div>
  )
}
