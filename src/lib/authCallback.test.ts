import { describe, expect, it } from 'vitest'
import { authFlowTypeForUrl, hasInvitationCallbackCredential } from './authCallback'

describe('Supabase email callback flow selection', () => {
  it('uses implicit handling for invitation tokens at the repository Pages path', () => {
    const url = 'https://acetonytiger.github.io/todd-family-website/?flow=invite&invitation_id=123#access_token=access&refresh_token=refresh&type=invite'
    expect(authFlowTypeForUrl(url)).toBe('implicit')
    expect(hasInvitationCallbackCredential(url)).toBe(true)
  })

  it('keeps recovery and ordinary sign-in callbacks on PKCE', () => {
    expect(authFlowTypeForUrl('https://acetonytiger.github.io/todd-family-website/?flow=recovery&code=one-time-code')).toBe('pkce')
    expect(authFlowTypeForUrl('https://acetonytiger.github.io/todd-family-website/?flow=invite&invitation_id=123')).toBe('pkce')
    expect(authFlowTypeForUrl('https://acetonytiger.github.io/todd-family-website/#access_token=access&refresh_token=refresh&type=invite')).toBe('pkce')
  })

  it('only marks a typed invite token callback as invitation credentials', () => {
    expect(hasInvitationCallbackCredential('https://example.test/?flow=invite#access_token=a&refresh_token=b&type=recovery')).toBe(false)
    expect(hasInvitationCallbackCredential('https://example.test/?flow=invite#access_token=a&type=invite')).toBe(false)
    expect(hasInvitationCallbackCredential('not a URL')).toBe(false)
  })
})
