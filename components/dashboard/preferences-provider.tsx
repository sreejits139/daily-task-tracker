'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'

/**
 * View preferences (filters, sort, columns, Today/To-dos toggles) saved to the
 * user's account in `user_preferences`, so they follow the user across
 * browsers. A copy is kept in this browser so the last choice shows straight
 * away while the saved one loads. Without migration 006 it falls back to the
 * browser copy only.
 */

type Prefs = Record<string, unknown>

interface PreferencesContextValue {
  prefs: Prefs
  setPreference: (key: string, value: unknown) => void
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null)

// Keys the app used to keep per browser; copied to the account on first load
const LEGACY_KEYS = [
  'taskListColumns',
  'taskListSort',
  'taskListFilters',
  'taskListShowOverview',
  'todayViewPrefs',
  'todosViewPrefs',
]

const SAVE_DELAY_MS = 400
const MIGRATION_HINT =
  'Preferences are only saved in this browser until you run supabase/migrations/006_add_user_preferences.sql in the Supabase SQL Editor.'

const cacheKey = (userId: string) => `userPrefs:${userId}`

function readJSON(key: string): unknown {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? undefined : JSON.parse(raw)
  } catch {
    return undefined
  }
}

function isObject(value: unknown): value is Prefs {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readLegacy(): Prefs {
  const out: Prefs = {}
  for (const key of LEGACY_KEYS) {
    const value = readJSON(key)
    if (value !== undefined) out[key] = value
  }
  return out
}

function isMissingTable(message: string) {
  return /user_preferences|merge_user_preferences|PGRST20[25]|42P01|42883/i.test(message)
}

export function PreferencesProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const supabase = useMemo(() => createClient(), [])
  const [prefs, setPrefs] = useState<Prefs>({})
  const prefsRef = useRef<Prefs>({})
  const pending = useRef<Prefs>({})
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dbAvailable = useRef(true)

  const writeCache = useCallback(
    (next: Prefs) => {
      try {
        localStorage.setItem(cacheKey(userId), JSON.stringify(next))
      } catch {
        /* storage blocked: the account copy still works */
      }
    },
    [userId]
  )

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const patch = pending.current
    pending.current = {}
    if (!dbAvailable.current || Object.keys(patch).length === 0) return
    const { error } = await supabase.rpc('merge_user_preferences', { p_patch: patch })
    if (error) {
      if (isMissingTable(error.message)) {
        dbAvailable.current = false
        console.warn(MIGRATION_HINT)
      } else {
        // Try again with the next change
        pending.current = { ...patch, ...pending.current }
        console.warn('Could not save preferences:', error.message)
      }
    }
  }, [supabase])

  const queueSave = useCallback(
    (patch: Prefs) => {
      Object.assign(pending.current, patch)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(flush, SAVE_DELAY_MS)
    },
    [flush]
  )

  const apply = useCallback(
    (next: Prefs) => {
      prefsRef.current = next
      setPrefs(next)
      writeCache(next)
    },
    [writeCache]
  )

  // Load: browser copy first (instant), then the account copy (wins)
  useEffect(() => {
    let cancelled = false
    const cached = readJSON(cacheKey(userId))
    const local: Prefs = { ...readLegacy(), ...(isObject(cached) ? cached : {}) }
    if (Object.keys(local).length > 0) {
      prefsRef.current = local
      // Reading browser storage after mount (not available during SSR)
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPrefs(local)
    }

    ;(async () => {
      const { data, error } = await supabase
        .from('user_preferences')
        .select('prefs')
        .eq('user_id', userId)
        .maybeSingle()
      if (cancelled) return
      if (error) {
        if (isMissingTable(error.message)) {
          dbAvailable.current = false
          console.warn(MIGRATION_HINT)
        } else {
          console.warn('Could not load preferences:', error.message)
        }
        return
      }
      const remote: Prefs = isObject(data?.prefs) ? data.prefs : {}
      // Changes made while loading win over both copies
      apply({ ...prefsRef.current, ...remote, ...pending.current })
      // Keys this browser has that the account doesn't yet (e.g. older
      // per-browser settings): save them to the account
      const missing: Prefs = {}
      for (const [key, value] of Object.entries(local)) {
        if (!(key in remote)) missing[key] = value
      }
      if (Object.keys(missing).length > 0) queueSave(missing)
    })()

    return () => {
      cancelled = true
    }
  }, [supabase, userId, apply, queueSave])

  // Send any unsaved change when the tab is hidden or closed
  useEffect(() => {
    const onHide = () => {
      if (Object.keys(pending.current).length > 0) void flush()
    }
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('pagehide', onHide)
      document.removeEventListener('visibilitychange', onHide)
      onHide()
    }
  }, [flush])

  const setPreference = useCallback(
    (key: string, value: unknown) => {
      apply({ ...prefsRef.current, [key]: value })
      queueSave({ [key]: value })
    },
    [apply, queueSave]
  )

  const value = useMemo(() => ({ prefs, setPreference }), [prefs, setPreference])
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>
}

/**
 * Read and change one saved preference. `normalize` turns whatever is stored
 * (possibly from an older version, or nothing) into a valid value. `Stored`
 * is the JSON shape the setter saves, when it differs from the value read.
 */
export function usePreference<T, Stored = T>(key: string, normalize: (raw: unknown) => T) {
  const ctx = useContext(PreferencesContext)
  if (!ctx) throw new Error('usePreference must be used inside PreferencesProvider')
  const { prefs, setPreference } = ctx
  const raw = prefs[key]
  // normalize is usually an inline function; key off the stored value only
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const value = useMemo(() => normalize(raw), [raw])
  const set = useCallback((next: Stored) => setPreference(key, next), [setPreference, key])
  return [value, set] as const
}

export function pickObject(raw: unknown): Prefs {
  return isObject(raw) ? raw : {}
}
