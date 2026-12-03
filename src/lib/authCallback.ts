/**
 * Supabase admin invitation links return an implicit token callback. The person
 * accepting the invite may be on a different device from the administrator who
 * sent it, so there is no PKCE verifier to exchange on the recipient's device.
 * Keep every other browser auth flow on PKCE.
 */
export function authFlowTypeForUrl(href: string): 'implicit' | 'pkce' {
  try {
    const url = new URL(href)
    const hash = new URLSearchParams(url.hash.replace(/^#/, ''))
    if (url.searchParams.get('flow') === 'invite' && hash.has('access_token')) return 'implicit'
  } catch {
    // A malformed URL must not change the secure default.
  }
  return 'pkce'
}

export function hasInvitationCallbackCredential(href: string): boolean {
  try {
    const url = new URL(href)
    const hash = new URLSearchParams(url.hash.replace(/^#/, ''))
    return url.searchParams.get('flow') === 'invite'
      && hash.get('type') === 'invite'
      && hash.has('access_token')
      && hash.has('refresh_token')
  } catch {
    return false
  }
}
