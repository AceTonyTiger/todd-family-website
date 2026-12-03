import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const authMock = vi.hoisted(() => ({
  callback: null as ((event: string, session: unknown) => void) | null,
  subscribed: false,
  user: { id: 'owner-user-id', email: 'owner@example.invalid' },
  session: null as unknown,
}))

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      onAuthStateChange: (callback: (event: string, session: unknown) => void) => {
        authMock.subscribed = true
        authMock.callback = callback
        return { data: { subscription: { unsubscribe: vi.fn() } } }
      },
      initialize: async () => {
        if (!authMock.subscribed) throw new Error('Auth initialized before callback listener registration')
        const session = { user: authMock.user, access_token: 'synthetic-test-token' }
        authMock.session = session
        authMock.callback?.('PASSWORD_RECOVERY', session)
        return { error: null }
      },
      getSession: async () => ({ data: { session: authMock.session }, error: null }),
    },
    from: () => ({ select: () => ({ eq: () => ({ limit: async () => ({ data: [], error: null }) }) }) }),
  },
}))

import { AuthProvider, useAuth } from './AuthProvider'

function AuthState() {
  const { secureLinkType, secureLinkUserId } = useAuth()
  return <output>{`${secureLinkType ?? 'none'}:${secureLinkUserId ?? 'none'}`}</output>
}

describe('email callback initialization', () => {
  it('subscribes before parsing a PKCE recovery callback and retains its validated user', async () => {
    authMock.callback = null
    authMock.session = null
    authMock.subscribed = false
    window.history.replaceState({}, '', '/?flow=recovery&code=synthetic-code')

    render(<AuthProvider><AuthState /></AuthProvider>)

    await waitFor(() => expect(screen.getByText('recovery:owner-user-id')).toBeInTheDocument())
    expect(authMock.subscribed).toBe(true)
  })
})
