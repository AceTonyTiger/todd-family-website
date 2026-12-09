import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { hasInvitationCallbackCredential } from '../lib/authCallback'
import { SITE_BRAND_NAME } from '../data/branding'
import { invalidatePrivateSessionCache } from '../lib/privateSessionCache'

export type FamilyRole = 'administrator' | 'family_member' | 'read_only'
export type MembershipStatus = 'invited' | 'active' | 'suspended' | 'revoked'
export type SecureLinkType = 'invite' | 'recovery'
export type Membership = { id: string; family_id: string; role: FamilyRole; status: MembershipStatus }
export type AuthContextValue = {
  client: SupabaseClient | null
  configured: boolean
  loading: boolean
  user: User | null
  secureLinkUserId: string | null
  secureLinkType: SecureLinkType | null
  membership: Membership | null
  familyName: string
  error: string | null
  signIn: (email: string, password: string) => Promise<string | null>
  signOut: () => Promise<void>
  requestPasswordReset: (email: string) => Promise<string | null>
  updatePassword: (password: string) => Promise<string | null>
  acceptInvitation: (invitationId: string) => Promise<string | null>
  refreshMembership: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

function hasAuthCallbackCredential() {
  if (typeof window === 'undefined') return false
  const query = new URLSearchParams(window.location.search)
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  return query.has('code') || query.has('token_hash') || hash.has('access_token')
}

let authCallbackCredentialPending = hasAuthCallbackCredential()
const invitationCallbackCredentialPending = typeof window !== 'undefined'
  && hasInvitationCallbackCredential(window.location.href)
function currentAuthCallbackFlow(): SecureLinkType | null {
  return typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('flow') as SecureLinkType | null
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [secureLinkUserId, setSecureLinkUserId] = useState<string | null>(null)
  const [secureLinkType, setSecureLinkType] = useState<SecureLinkType | null>(null)
  const [membership, setMembership] = useState<Membership | null>(null)
  const [familyName, setFamilyName] = useState(SITE_BRAND_NAME)
  const [loading, setLoading] = useState(Boolean(supabase))
  const [error, setError] = useState<string | null>(null)
  const currentUserId = useRef<string | undefined>(undefined)
  const membershipRequest = useRef(0)
  const hasVerifiedMembership = useRef(false)

  const loadMembership = useCallback(async (userId?: string) => {
    if (!supabase) { setLoading(false); return }
    const id = userId ?? currentUserId.current
    if (!id) { hasVerifiedMembership.current = false; setMembership(null); setLoading(false); return }
    const requestId = ++membershipRequest.current
    // Keep the authenticated page mounted during focus, timer, and token refresh
    // checks. RLS remains authoritative while this background check is in flight.
    if (!hasVerifiedMembership.current) setLoading(true)
    const { data, error: membershipError } = await supabase.from('family_memberships')
      .select('id,family_id,role,status').eq('user_id', id).limit(1)
    if (requestId !== membershipRequest.current || currentUserId.current !== id) return
    if (membershipError) {
      setError('We could not verify your family membership. Please try again.')
      // A transient Data API error must not blank the page or redirect home.
      // The database still enforces current membership on every protected query.
      setLoading(false)
      return
    }
    const current = (data?.[0] as Membership | undefined) ?? null
    hasVerifiedMembership.current = true
    setMembership(current)
    if (current) {
      const { data: family } = await supabase.from('families').select('name').eq('id', current.family_id).maybeSingle()
      if (family?.name) setFamilyName(family.name as string)
    }
    setError(null)
    setLoading(false)
  }, [])

  useEffect(() => {
    if (!supabase) { setLoading(false); return }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setUser(session?.user ?? null)
      if (!session?.user) {
        invalidatePrivateSessionCache()
        currentUserId.current = undefined
        membershipRequest.current += 1
        hasVerifiedMembership.current = false
        setMembership(null)
        setSecureLinkUserId(null)
        setSecureLinkType(null)
        setLoading(false)
      } else {
        const changedAccount = currentUserId.current !== session.user.id
        if (changedAccount) invalidatePrivateSessionCache()
        currentUserId.current = session.user.id
        if (changedAccount) { membershipRequest.current += 1; hasVerifiedMembership.current = false; setMembership(null); setLoading(true) }
        // A saved session alone must never authorize an invitation or recovery password change.
        // Supabase emits SIGNED_IN/PASSWORD_RECOVERY when it validates a fresh email callback.
        if (event === 'PASSWORD_RECOVERY' && currentAuthCallbackFlow() === 'recovery') {
          authCallbackCredentialPending = false
          setSecureLinkUserId(session.user.id)
          setSecureLinkType('recovery')
        } else if (event === 'SIGNED_IN') {
          if (authCallbackCredentialPending && invitationCallbackCredentialPending && currentAuthCallbackFlow() === 'invite') {
            setSecureLinkUserId(session.user.id)
            setSecureLinkType('invite')
          }
          authCallbackCredentialPending = false
        }
        // Defer Data API work until after the auth callback releases its internal lock.
        if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'USER_UPDATED') {
          queueMicrotask(() => { void loadMembership(session.user.id) })
        }
      }
    })
    // The shared Supabase client defers callback parsing until this listener is
    // registered, so a legitimate PKCE recovery event cannot be lost on a fast
    // page load. initialize() is idempotent; getSession() below awaits it too.
    void supabase.auth.initialize().then(({ error: callbackError }) => {
      if (callbackError) {
        console.warn('[auth] Email callback validation failed.', {
          name: callbackError.name,
          status: callbackError.status,
          code: 'code' in callbackError ? callbackError.code : undefined,
          message: callbackError.message,
        })
      }
    })
    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (sessionError) setError('Your sign-in session could not be read. Please sign in again.')
      setUser(data.session?.user ?? null)
      if (data.session?.user) {
        currentUserId.current = data.session.user.id
        void loadMembership(data.session.user.id)
      }
      else setLoading(false)
    })
    return () => subscription.unsubscribe()
  }, [loadMembership])

  useEffect(() => {
    if (!user) return
    const refresh = () => { void loadMembership(user.id) }
    window.addEventListener('focus', refresh)
    const interval = window.setInterval(refresh, 60_000)
    return () => { window.removeEventListener('focus', refresh); window.clearInterval(interval) }
  }, [user, loadMembership])

  // Keep private in-memory archive snapshots current while a signed-in user is
  // active. The payload is ignored; events only invalidate the local cache.
  useEffect(() => {
    const authClient = supabase
    if (!authClient || !user || membership?.status !== 'active' || !membership.family_id) return
    const tables = ['family_members', 'family_relationships', 'family_locations', 'family_events', 'family_event_people', 'family_media_references', 'family_media_people', 'family_member_profile_media', 'family_media_albums']
    const channel = authClient.channel(`private-archive-cache-${user.id}-${membership.family_id}`)
    let refreshTimer: number | undefined
    const onArchiveChange = () => {
      invalidatePrivateSessionCache()
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => window.dispatchEvent(new Event('private-archive-updated')), 120)
    }
    for (const table of tables) channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `family_id=eq.${membership.family_id}` }, onArchiveChange)
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'family_memberships', filter: `user_id=eq.${user.id}` }, () => {
      onArchiveChange()
      queueMicrotask(() => { void loadMembership(user.id) })
    })
    channel.subscribe()
    return () => { if (refreshTimer !== undefined) window.clearTimeout(refreshTimer); void authClient.removeChannel(channel) }
  }, [user?.id, membership?.family_id, membership?.status, loadMembership])

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) return 'Authentication is not configured yet.'
    setError(null)
    const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (signInError) {
      console.warn('[auth] Password sign-in failed.', { status: signInError.status, code: 'code' in signInError ? signInError.code : undefined, message: signInError.message })
      return 'Sign-in failed. Check your email and password, then try again.'
    }
    setSecureLinkUserId(null)
    setSecureLinkType(null)
    return null
  }, [])

  const signOut = useCallback(async () => {
    if (!supabase) return
    invalidatePrivateSessionCache()
    await supabase.auth.signOut({ scope: 'local' })
    setUser(null)
    setSecureLinkUserId(null)
    setSecureLinkType(null)
    setMembership(null)
  }, [])

  const requestPasswordReset = useCallback(async (email: string) => {
    if (!supabase) return 'Authentication is not configured yet.'
    const redirect = new URL(import.meta.env.BASE_URL, window.location.origin)
    redirect.searchParams.set('flow', 'recovery')
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: redirect.toString() })
    if (resetError) {
      console.warn('[auth] Password recovery request failed.', { status: resetError.status, code: 'code' in resetError ? resetError.code : undefined, message: resetError.message })
      return 'We could not send a reset request. Check the address and try again.'
    }
    return null
  }, [])

  const updatePassword = useCallback(async (password: string) => {
    if (!supabase) return 'Authentication is not configured yet.'
    const { data: { session }, error: sessionError } = await supabase.auth.getSession()
    if (sessionError) {
      console.error('[auth] Could not read the invitation/recovery session before password update.', {
        name: sessionError.name,
        status: sessionError.status,
        code: 'code' in sessionError ? sessionError.code : undefined,
        message: sessionError.message,
      })
      return `Supabase could not read the secure link session (${sessionError.message}). Reopen the latest email link and try again.`
    }
    if (!session?.access_token) {
      console.error('[auth] Password update requested without an active secure-link session.')
      return 'No active invitation or recovery session was found. Open the latest email link in this browser and try again.'
    }
    if (!session.user || secureLinkUserId !== session.user.id || !secureLinkType) {
      console.error('[auth] Password update blocked because this session did not come from a validated email link.')
      return 'This browser does not have a validated invitation or recovery session. Open the newest secure email link in this browser before choosing a password.'
    }
    const { error: updateError } = await supabase.auth.updateUser({ password })
    if (!updateError) { setSecureLinkUserId(null); setSecureLinkType(null); return null }
    const code = 'code' in updateError && updateError.code ? updateError.code : undefined
    const diagnostic = code ?? (updateError.status ? `HTTP ${updateError.status}` : updateError.name)
    console.error('[auth] Supabase password update failed.', {
      name: updateError.name,
      status: updateError.status,
      code,
      message: updateError.message,
    })
    return `Supabase Auth rejected the password update (${diagnostic}): ${updateError.message}`
  }, [secureLinkType, secureLinkUserId])

  const acceptInvitation = useCallback(async (invitationId: string) => {
    if (!supabase || !user) return 'Sign in through the invitation link first.'
    const { error: acceptError } = await supabase.rpc('accept_family_invitation', { invitation_id: invitationId })
    if (acceptError) return 'This invitation could not be accepted. It may have expired or been revoked.'
    await loadMembership(user.id)
    const url = new URL(window.location.href)
    url.searchParams.delete('flow')
    url.searchParams.delete('invitation_id')
    window.history.replaceState({}, '', url.toString())
    return null
  }, [loadMembership, user])

  const value = useMemo<AuthContextValue>(() => ({
    client: supabase, configured: Boolean(supabase), loading, user, secureLinkUserId, secureLinkType, membership, familyName, error,
    signIn, signOut, requestPasswordReset, updatePassword, acceptInvitation,
    refreshMembership: () => loadMembership(),
  }), [loading, user, membership, familyName, error, signIn, signOut, requestPasswordReset, updatePassword, acceptInvitation, loadMembership])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider.')
  return context
}
