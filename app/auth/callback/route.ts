import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { OAUTH_NEXT_COOKIE, OAUTH_NEXT_PATH } from '@/lib/oauth-next'
import { safeNext } from '@/lib/safe-next'
import { createClient } from '@/lib/supabase/server'

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')

  // Only set when this browser just started a Google sign-in
  const cookieStore = await cookies()
  const oauthNext = cookieStore.get(OAUTH_NEXT_COOKIE)?.value
  if (oauthNext !== undefined) cookieStore.delete({ name: OAUTH_NEXT_COOKIE, path: OAUTH_NEXT_PATH })
  const next = safeNext(searchParams.get('next') ?? oauthNext)

  if (code) {
    const supabase = await createClient()
    const { data, error } = await supabase.auth.exchangeCodeForSession(code)

    if (!error) {
      // Password reset links go to the new-password page. supabase-js returns
      // redirectType but leaves it out of its types.
      const isRecovery = (data as { redirectType?: string | null }).redirectType === 'recovery'
      const destination = isRecovery ? '/reset-password' : next
      // Success - redirect to dashboard
      const forwardedHost = request.headers.get('x-forwarded-host')
      const isLocalEnv = process.env.NODE_ENV === 'development'

      if (isLocalEnv) {
        return NextResponse.redirect(`${origin}${destination}`)
      } else if (forwardedHost) {
        return NextResponse.redirect(`https://${forwardedHost}${destination}`)
      } else {
        return NextResponse.redirect(`${origin}${destination}`)
      }
    } else {
      // Log error for debugging
      console.error('Auth callback error:', error)
    }
  }

  // Google sign-in was cancelled or failed: back to login, keeping any invite.
  // Expired email links also land here, and need the email link page below.
  if (oauthNext !== undefined && searchParams.get('error_code') !== 'otp_expired') {
    return NextResponse.redirect(`${origin}/login?error=google&next=${encodeURIComponent(next)}`)
  }

  // Return the user to an error page with instructions
  return NextResponse.redirect(`${origin}/auth/auth-code-error`)
}
