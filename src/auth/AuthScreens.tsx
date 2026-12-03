import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from './AuthProvider'
import { SITE_BRAND_NAME, SITE_BRAND_SUBTITLE } from '../data/branding'
import { FamilyTreeLogo } from '../components/FamilyTreeLogo'

function AuthBrand() {
  return <div className="auth-brand"><FamilyTreeLogo className="auth-brand-logo" /><div><strong>{SITE_BRAND_NAME}</strong><small>{SITE_BRAND_SUBTITLE}</small></div></div>
}

export function LoginScreen({ message }: { message?: string }) {
  const { signIn, requestPasswordReset, configured } = useAuth()
  const [mode, setMode] = useState<'login' | 'reset'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState(message ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true)
    const result = mode === 'login' ? await signIn(email, password) : await requestPasswordReset(email)
    setBusy(false)
    if (result) setError(result)
    else if (mode === 'reset') setNotice('If an invited account matches that address, a password reset link has been sent.')
  }

  return <main className="auth-page"><div className="auth-photo" role="img" aria-label="Scottish Highlands at dawn" /><div className="auth-shade" />
    <section className="auth-panel"><AuthBrand /><div className="auth-form-wrap"><p className="eyebrow">Private family archive</p><h1>{mode === 'login' ? 'Welcome back.' : 'Reset your password.'}</h1>
      <p className="auth-intro">{mode === 'login' ? 'Sign in with your family invitation to continue.' : 'We will email a secure reset link if the account is invited.'}</p>
      {!configured && <p className="auth-alert" role="status">Supabase browser configuration is missing. Add the project URL and publishable key to your local environment before signing in.</p>}
      {notice && <p className="auth-success" role="status">{notice}</p>}{error && <p className="auth-alert" role="alert">{error}</p>}
      <form onSubmit={submit}>
        <label htmlFor="auth-email">Email address</label><input id="auth-email" autoComplete="email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        {mode === 'login' && <><label htmlFor="auth-password">Password</label><input id="auth-password" autoComplete="current-password" type="password" required value={password} onChange={(event) => setPassword(event.target.value)} />
          <button type="button" className="auth-inline-link" onClick={() => { setMode('reset'); setNotice(''); setError('') }}>Forgot password?</button></>}
        <button className="auth-submit" type="submit" disabled={busy || !configured}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in securely' : 'Send reset link'} <span>↗</span></button>
      </form>
      {mode === 'reset' && <button className="auth-inline-link reset-back" onClick={() => { setMode('login'); setNotice(''); setError('') }}>Return to sign in</button>}
      <div className="invite-only-note"><span>◇</span><p>Access is invitation-only. Public account registration is disabled.</p></div>
      <small className="auth-prototype-note">Private access is enforced by Supabase membership and database policies.</small>
    </div><div className="auth-panel-foot">{SITE_BRAND_NAME} · Private archive</div></section>
  </main>
}

export function PasswordFlowScreen({ flow, invitationId }: { flow: 'invite' | 'recovery'; invitationId?: string }) {
  const { client, user, secureLinkUserId, secureLinkType, loading, updatePassword, acceptInvitation } = useAuth()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [linkStatus, setLinkStatus] = useState<'checking' | 'valid' | 'invalid'>('checking')

  useEffect(() => {
    let cancelled = false
    async function validateLink() {
      if (loading) return
      if (!client || !user || secureLinkUserId !== user.id || secureLinkType !== flow) {
        setLinkStatus('invalid')
        return
      }
      if (flow === 'recovery') {
        setLinkStatus('valid')
        return
      }
      if (!invitationId) {
        setLinkStatus('invalid')
        return
      }
      const { data, error: invitationError } = await client.from('family_invitations')
        .select('id,auth_user_id,email,status,expires_at').eq('id', invitationId).maybeSingle()
      const matches = !invitationError && data?.auth_user_id === user.id
        && data.email?.trim().toLowerCase() === user.email?.trim().toLowerCase()
        && data.status === 'pending' && new Date(data.expires_at).getTime() > Date.now()
      if (cancelled) return
      if (!matches) {
        if (invitationError) console.warn('[auth] Invitation/session binding could not be verified.', { code: 'code' in invitationError ? invitationError.code : undefined, message: invitationError.message })
        setLinkStatus('invalid')
        return
      }
      setLinkStatus('valid')
    }
    void validateLink()
    return () => { cancelled = true }
  }, [client, flow, invitationId, loading, secureLinkType, secureLinkUserId, user])

  async function stillOwnsInvitation() {
    if (flow !== 'invite') return true
    if (!client || !user || !invitationId) return false
    const { data, error: invitationError } = await client.from('family_invitations')
      .select('id,auth_user_id,email,status,expires_at').eq('id', invitationId).maybeSingle()
    return !invitationError && data?.auth_user_id === user.id
      && data.email?.trim().toLowerCase() === user.email?.trim().toLowerCase()
      && data.status === 'pending' && new Date(data.expires_at).getTime() > Date.now()
  }

  async function submit(event: FormEvent) {
    event.preventDefault(); setError('')
    if (!user || secureLinkUserId !== user.id || secureLinkType !== flow || linkStatus !== 'valid') { setError('This secure email link is no longer valid in this browser. No password was changed.'); return }
    if (password.length < 12) { setError('Use at least 12 characters for the password.'); return }
    if (password !== confirm) { setError('The passwords do not match.'); return }
    if (flow === 'invite' && !invitationId) { setError('The invitation identifier is missing. Ask the administrator to resend the invitation.'); return }
    setBusy(true)
    if (!await stillOwnsInvitation()) {
      setBusy(false)
      setLinkStatus('invalid')
      setError('This invitation does not belong to the signed-in account or has expired. No password was changed.')
      return
    }
    const updateError = await updatePassword(password)
    if (updateError) { setBusy(false); setError(updateError); return }
    if (flow === 'invite') {
      const acceptError = await acceptInvitation(invitationId!)
      if (acceptError) { setBusy(false); setError(acceptError); return }
    } else {
      const url = new URL(window.location.href); url.searchParams.delete('flow'); window.history.replaceState({}, '', url.toString())
    }
    setBusy(false)
    window.location.assign(window.location.pathname)
  }

  if (loading || linkStatus === 'checking') return <main className="auth-status-page"><AuthBrand /><p>Checking your secure email link…</p></main>
  if (linkStatus === 'invalid') return <main className="auth-status-page"><AuthBrand /><section className="membership-card"><span className="membership-lock">◇</span><p className="eyebrow">Secure link check</p><h1>We could not validate this link.</h1><p>No password was changed. Open the newest invitation or recovery link in the same browser where it was requested. If another account is already signed in, this link must first establish its own validated session.</p><button className="auth-submit" onClick={() => { window.location.assign(window.location.pathname) }}>Return to the signed-in page <span>↗</span></button></section></main>

  return <main className="auth-page"><div className="auth-photo" role="img" aria-label="Scottish Highlands at dawn" /><div className="auth-shade" /><section className="auth-panel"><AuthBrand /><div className="auth-form-wrap"><p className="eyebrow">{flow === 'invite' ? 'Complete your invitation' : 'Account recovery'}</p><h1>Choose a password.</h1><p className="auth-intro">Use at least 12 characters. Your password is managed by Supabase Auth.</p>
    {error && <p className="auth-alert" role="alert">{error}</p>}
    <form onSubmit={submit}><label htmlFor="new-password">New password</label><input id="new-password" autoComplete="new-password" type="password" minLength={12} required value={password} onChange={(e) => setPassword(e.target.value)} /><label htmlFor="confirm-password">Confirm password</label><input id="confirm-password" autoComplete="new-password" type="password" minLength={12} required value={confirm} onChange={(e) => setConfirm(e.target.value)} /><button className="auth-submit" type="submit" disabled={busy}>{busy ? 'Saving securely…' : 'Save password'} <span>↗</span></button></form>
    {flow === 'invite' && <button className="auth-inline-link reset-back" onClick={() => { window.location.assign(window.location.pathname) }}>Cancel invitation setup</button>}
  </div><div className="auth-panel-foot">{SITE_BRAND_NAME} · Private archive</div></section></main>
}

export function MembershipPendingScreen() {
  const { client, user, membership, signOut, acceptInvitation, refreshMembership } = useAuth()
  const [invitationId, setInvitationId] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!client || !user || membership?.status !== 'invited') return
    void client.from('family_invitations').select('id').eq('auth_user_id', user.id).eq('status', 'pending').gt('expires_at', new Date().toISOString()).limit(1)
      .then(({ data }) => setInvitationId(data?.[0]?.id ?? ''))
  }, [client, user, membership?.status])
  const message = membership?.status === 'revoked' ? 'Your family access has been revoked.' : membership?.status === 'suspended' ? 'Your family access is suspended.' : membership?.status === 'invited' ? 'An administrator has invited this account. Accept the invitation to activate family access.' : 'This account is not an active member of the family archive.'
  async function accept() { setBusy(true); const result = await acceptInvitation(invitationId); setBusy(false); if (result) setError(result); else await refreshMembership() }
  return <main className="auth-status-page"><AuthBrand /><section className="membership-card"><span className="membership-lock">◇</span><p className="eyebrow">Membership verification</p><h1>Family access is not active.</h1><p>{message}</p>{error && <p className="auth-alert" role="alert">{error}</p>}{membership?.status === 'invited' && invitationId && <button className="auth-submit" disabled={busy} onClick={() => void accept()}>{busy ? 'Accepting…' : 'Accept family invitation'} <span>↗</span></button>}<button className="auth-inline-link reset-back" onClick={() => void signOut()}>Sign out</button></section></main>
}
