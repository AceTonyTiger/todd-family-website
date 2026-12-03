import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import App, { ProtectedRoute } from './App'
import { AuthContext, type AuthContextValue, type Membership } from './auth/AuthProvider'
import { PasswordFlowScreen } from './auth/AuthScreens'

const membership = (role: Membership['role'], status: Membership['status'] = 'active'): Membership => ({
  id: 'membership-test', family_id: 'family-test', role, status,
})

function authValue(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    client: null, configured: false, loading: false, user: null, secureLinkUserId: null, secureLinkType: null, membership: null,
    familyName: 'Our Family Heritage', error: null,
    signIn: vi.fn(async () => null), signOut: vi.fn(async () => undefined),
    requestPasswordReset: vi.fn(async () => null), updatePassword: vi.fn(async () => null),
    acceptInvitation: vi.fn(async () => null), refreshMembership: vi.fn(async () => undefined),
    ...overrides,
  }
}

describe('private family access', () => {
  it('shows only the login interface without an authenticated session', async () => {
    render(<App />)
    expect(await screen.findByRole('heading', { name: /welcome back/i })).toBeInTheDocument()
    expect(screen.getByLabelText(/email address/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: /main navigation/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /the todd family/i })).not.toBeInTheDocument()
    expect(document.querySelector('.feature-card')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /create account|sign up/i })).not.toBeInTheDocument()
  })

  it('does not render protected content for an unapproved or revoked account', () => {
    for (const status of ['invited', 'suspended', 'revoked'] as const) {
      const value = authValue({
        user: { id: 'user-test', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' },
        membership: membership('family_member', status),
      })
      const { unmount } = render(<AuthContext.Provider value={value}><ProtectedRoute><p>Private archive</p></ProtectedRoute></AuthContext.Provider>)
      expect(screen.queryByText('Private archive')).not.toBeInTheDocument()
      expect(screen.getByRole('heading', { name: /family access is not active/i })).toBeInTheDocument()
      unmount()
    }
  })

  it('denies the administrator route to family members and read-only users', () => {
    for (const role of ['family_member', 'read_only'] as const) {
      const value = authValue({
        user: { id: 'user-test', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' },
        membership: membership(role),
      })
      const { unmount } = render(<AuthContext.Provider value={value}><ProtectedRoute role="administrator"><p>Admin controls</p></ProtectedRoute></AuthContext.Provider>)
      expect(screen.queryByText('Admin controls')).not.toBeInTheDocument()
      expect(screen.getByRole('heading', { name: /administrator access required/i })).toBeInTheDocument()
      unmount()
    }
  })

  it('allows an active administrator through the administrator route', () => {
    const value = authValue({
      user: { id: 'user-test', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' },
      membership: membership('administrator'),
    })
    render(<AuthContext.Provider value={value}><ProtectedRoute role="administrator"><p>Admin controls</p></ProtectedRoute></AuthContext.Provider>)
    expect(screen.getByText('Admin controls')).toBeInTheDocument()
  })

  it('does not show a password form for a saved administrator session without a validated email callback', async () => {
    const updatePassword = vi.fn(async () => null)
    const value = authValue({
      user: { id: 'admin-user', email: 'admin@example.invalid', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' },
      membership: membership('administrator'), updatePassword,
    })
    render(<AuthContext.Provider value={value}><PasswordFlowScreen flow="invite" invitationId="invite-test" /></AuthContext.Provider>)
    expect(await screen.findByRole('heading', { name: /we could not validate this link/i })).toBeInTheDocument()
    expect(screen.queryByLabelText(/new password/i)).not.toBeInTheDocument()
    expect(updatePassword).not.toHaveBeenCalled()
  })

  it('rejects an invitation bound to another account even when a secure-link session exists', async () => {
    const updatePassword = vi.fn(async () => null)
    const maybeSingle = vi.fn(async () => ({ data: {
      id: 'invite-test', auth_user_id: 'invitee-user', email: 'member@example.invalid', status: 'pending',
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    }, error: null }))
    const client = { from: vi.fn(() => ({ select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) })) })) } as unknown as AuthContextValue['client']
    const value = authValue({
      client,
      user: { id: 'admin-user', email: 'admin@example.invalid', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' },
      secureLinkUserId: 'admin-user', secureLinkType: 'invite', membership: membership('administrator'), updatePassword,
    })
    render(<AuthContext.Provider value={value}><PasswordFlowScreen flow="invite" invitationId="invite-test" /></AuthContext.Provider>)
    expect(await screen.findByRole('heading', { name: /we could not validate this link/i })).toBeInTheDocument()
    expect(maybeSingle).toHaveBeenCalledOnce()
    expect(screen.queryByLabelText(/new password/i)).not.toBeInTheDocument()
    expect(updatePassword).not.toHaveBeenCalled()
  })
})
