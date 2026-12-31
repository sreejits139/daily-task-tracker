'use client'

import { useCallback } from 'react'
import { useSearchParams } from 'next/navigation'

/** The list in the address bar, or null on the page with all lists. */
export function useOpenListId() {
  return useSearchParams().get('list')
}

/**
 * Switches between lists without asking the server for a page, so it also works
 * without a signal. Only for use while the Lists page is already open.
 */
export function useOpenList() {
  return useCallback((listId: string | null) => {
    window.history.pushState(null, '', listId ? `/dashboard?list=${listId}` : '/dashboard?view=lists')
  }, [])
}
