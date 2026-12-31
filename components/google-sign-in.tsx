'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { OAUTH_NEXT_COOKIE, OAUTH_NEXT_PATH } from '@/lib/oauth-next'
import { Button } from '@/components/ui/button'

/** Google sign-in and sign-up are the same action: a first sign-in creates the account. */
export function GoogleSignIn({ next, disabled }: { next: string; disabled?: boolean }) {
  const [redirecting, setRedirecting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Coming back with the browser's Back button can restore this page mid-redirect
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) setRedirecting(false)
    }
    window.addEventListener('pageshow', onPageShow)
    return () => window.removeEventListener('pageshow', onPageShow)
  }, [])

  const signIn = async () => {
    setError(null)
    setRedirecting(true)
    const secure = window.location.protocol === 'https:' ? '; Secure' : ''
    document.cookie = `${OAUTH_NEXT_COOKIE}=${encodeURIComponent(next)}; Path=${OAUTH_NEXT_PATH}; Max-Age=600; SameSite=Lax${secure}`

    const { error: oauthError } = await createClient().auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        // Always show the account picker, so people with several Google accounts can choose
        queryParams: { prompt: 'select_account' },
      },
    })
    if (oauthError) {
      setError("Couldn't open Google sign-in. Please try again.")
      setRedirecting(false)
    }
  }

  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" className="w-full" onClick={signIn} disabled={disabled || redirecting}>
        <svg viewBox="0 0 48 48" className="mr-2 h-4 w-4" aria-hidden="true">
          <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
          <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
          <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
          <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
        </svg>
        {redirecting ? 'Opening Google...' : 'Continue with Google'}
      </Button>
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  )
}
