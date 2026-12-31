/**
 * Remembers where to go after Google sign-in. Kept in a short-lived cookie rather than in the
 * callback URL, because Supabase only accepts callback URLs that match its Redirect URLs list.
 */
export const OAUTH_NEXT_COOKIE = 'oauth_next'
export const OAUTH_NEXT_PATH = '/auth/callback'
