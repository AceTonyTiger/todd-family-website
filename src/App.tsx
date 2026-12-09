import { lazy, Suspense, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import { LoginScreen, MembershipPendingScreen, PasswordFlowScreen } from './auth/AuthScreens'
import { Navigation } from './components/Navigation'
import { Home } from './pages/Home'
import { features } from './data/features'
import { WelcomeScreen } from './components/WelcomeScreen'
import { ViewAsContext, useViewAs } from './auth/ViewAsContext'
import type { FamilyRole } from './auth/AuthProvider'
import { SITE_BRAND_NAME, SITE_BRAND_SUBTITLE } from './data/branding'
import { FamilyTreeLogo } from './components/FamilyTreeLogo'

const FeaturePage = lazy(() => import('./pages/FeaturePage').then(({ FeaturePage }) => ({ default: FeaturePage })))
const FamilyStories = lazy(() => import('./pages/FamilyStories').then(({ FamilyStories }) => ({ default: FamilyStories })))
const Administration = lazy(() => import('./admin/Administration').then(({ Administration }) => ({ default: Administration })))
const FamilyArchive = lazy(() => import('./pages/FamilyArchive').then(({ FamilyArchive }) => ({ default: FamilyArchive })))
const MediaLibrary = lazy(() => import('./pages/ArchiveMediaLibrary').then(({ ArchiveMediaLibrary }) => ({ default: ArchiveMediaLibrary })))
const FamilyHistory = lazy(() => import('./pages/FamilyHistory').then(({ FamilyHistory }) => ({ default: FamilyHistory })))
const FamilyMap = lazy(() => import('./pages/FamilyMap').then(({ FamilyMap }) => ({ default: FamilyMap })))
const FamilyStatistics = lazy(() => import('./pages/FamilyStatistics').then(({ FamilyStatistics }) => ({ default: FamilyStatistics })))
const Timeline = lazy(() => import('./pages/Timeline').then(({ Timeline }) => ({ default: Timeline })))
const Noticeboard = lazy(() => import('./pages/Noticeboard').then(({ Noticeboard }) => ({ default: Noticeboard })))
const ArchiveContributions = lazy(() => import('./pages/ArchiveContributions').then(({ ArchiveContributions }) => ({ default: ArchiveContributions })))
const FamilyMemberRequests = lazy(() => import('./pages/FamilyMemberRequests').then(({ FamilyMemberRequests }) => ({ default: FamilyMemberRequests })))

type Appearance = { site_title: string; site_subtitle: string; hero_image_path: string; appearance: { default_tree_person_id?: string; welcome_enabled?: boolean; welcome_media_ids?: string[]; welcome_music_enabled?: boolean; welcome_music_media_id?: string; welcome_music_volume?: number } }
const defaultAppearance: Appearance = { site_title: SITE_BRAND_NAME, site_subtitle: SITE_BRAND_SUBTITLE, hero_image_path: '/images/highlands-dawn.jpg', appearance: {} }
const knownPages = new Set(['home', 'family-tree', 'family-members', 'family-map', 'family-profile', 'photo-albums', 'home-movies', 'administration', 'family-history', 'family-stories', 'family-recipes', 'noticeboard', 'archive-contributions', 'family-member-requests', 'personal-scrapbooks', 'timeline', 'family-statistics', 'time-capsule'])
function routeFromLocation() {
  const params = new URLSearchParams(window.location.search)
  const page = params.get('page')
  return { page: page && knownPages.has(page) ? page : 'home', person: params.get('page') === 'family-profile' ? params.get('person') ?? '' : '' }
}
function routeUrl(page: string, person: string) {
  const url = new URL(window.location.href)
  url.searchParams.delete('flow'); url.searchParams.delete('invitation_id')
  if (page === 'home') url.searchParams.delete('page')
  else url.searchParams.set('page', page)
  if (page === 'family-profile' && person) url.searchParams.set('person', person)
  else url.searchParams.delete('person')
  return `${url.pathname}${url.search}${url.hash}`
}

export default function App() {
  return <AuthProvider><AuthenticatedApplication /></AuthProvider>
}

export function ProtectedRoute({ children, role }: { children: ReactNode; role?: 'administrator' }) {
  const { user, membership } = useAuth()
  if (!user || !membership || membership.status !== 'active') return <MembershipPendingScreen />
  if (role === 'administrator' && membership.role !== 'administrator') return <AccessDenied />
  return <>{children}</>
}

function AccessDenied() {
  const { signOut } = useAuth()
  return <main className="auth-status-page"><section className="membership-card"><span className="membership-lock">◇</span><p className="eyebrow">Restricted section</p><h1>Administrator access required.</h1><p>This request is also checked by Supabase database policies.</p><button className="auth-inline-link reset-back" onClick={() => void signOut()}>Sign out</button></section></main>
}

function AuthenticatedApplication() {
  const { configured, loading, user, membership } = useAuth()
  if (loading) return <main className="auth-status-page"><FamilyTreeLogo className="auth-status-logo" /><p>Checking your private family session…</p></main>
  if (!user) {
    const flow = new URLSearchParams(window.location.search).get('flow')
    const message = !configured ? undefined : flow === 'invite' ? 'We could not validate that invitation link. Open the latest invitation email in this browser or ask an administrator to resend it.' : flow === 'recovery' ? 'Open the password reset link from your email in this browser.' : undefined
    return <LoginScreen message={message} />
  }
  const params = new URLSearchParams(window.location.search)
  const flow = params.get('flow')
  if (flow === 'invite' || flow === 'recovery') return <PasswordFlowScreen flow={flow} invitationId={params.get('invitation_id') ?? undefined} />
  if (!membership || membership.status !== 'active') return <MembershipPendingScreen />
  return <ProtectedRoute><PrivateFamilySite /></ProtectedRoute>
}

function PrivateFamilySite() {
  const { membership } = useAuth()
  const [previewRole, setPreviewRole] = useState<FamilyRole | null>(() => {
    try { const saved = window.sessionStorage.getItem('todd-family-view-as'); return saved === 'administrator' || saved === 'family_member' || saved === 'read_only' ? saved : null } catch { return null }
  })
  useEffect(() => { try { if (previewRole) window.sessionStorage.setItem('todd-family-view-as', previewRole); else window.sessionStorage.removeItem('todd-family-view-as') } catch { /* View mode still works for the active page if session storage is unavailable. */ } }, [previewRole])
  const actualRole = membership?.role ?? 'read_only'
  return <ViewAsContext.Provider value={{ actualRole, previewRole, effectiveRole: previewRole ?? actualRole, setPreviewRole }}><PrivateFamilyLayout /></ViewAsContext.Provider>
}

function PrivateFamilyLayout() {
  const { client, membership, user, signOut } = useAuth()
  const { actualRole, effectiveRole, previewRole, setPreviewRole } = useViewAs()
  const [initialRoute] = useState(routeFromLocation)
  const [current, setCurrent] = useState(initialRoute.page)
  const [selectedPersonId, setSelectedPersonId] = useState(initialRoute.person)
  const [selectedMediaId, setSelectedMediaId] = useState('')
  const [selectedMediaQueueIds, setSelectedMediaQueueIds] = useState<string[]>([])
  const [sidebarExpanded, setSidebarExpanded] = useState(() => {
    try { return window.localStorage.getItem('todd-family-sidebar-expanded') !== 'false' } catch { return true }
  })
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [smallViewport, setSmallViewport] = useState(() => window.matchMedia('(max-width: 760px)').matches)
  const [appearance, setAppearance] = useState<Appearance>(defaultAppearance)
  const [featureSettings, setFeatureSettings] = useState<Record<string, boolean>>(() => Object.fromEntries(features.map((item) => [item.id, item.enabled])))
  const [settingsReady, setSettingsReady] = useState(false)
  const [settingsError, setSettingsError] = useState(false)
  const [showWelcome, setShowWelcome] = useState(false)
  const welcomeSessionKey = `todd-family-welcome:${membership?.family_id ?? ''}:${user?.id ?? ''}`

  useEffect(() => {
    document.title = `${SITE_BRAND_NAME} — ${SITE_BRAND_SUBTITLE}`
  }, [])

  useEffect(() => {
    try { window.localStorage.setItem('todd-family-sidebar-expanded', String(sidebarExpanded)) } catch { /* The sidebar remains controllable for the current session. */ }
  }, [sidebarExpanded])

  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)')
    const update = () => { setSmallViewport(media.matches); if (!media.matches) setMobileSidebarOpen(false) }
    update()
    media.addEventListener?.('change', update)
    return () => media.removeEventListener?.('change', update)
  }, [])
  useEffect(() => {
    if (!mobileSidebarOpen) return
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMobileSidebarOpen(false) }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [mobileSidebarOpen])

  useEffect(() => {
    const previousRestoration = window.history.scrollRestoration
    window.history.scrollRestoration = 'manual'
    const initial = routeFromLocation()
    window.history.replaceState({ ...(window.history.state ?? {}), toddFamily: true, route: initial.page, person: initial.person, scrollY: window.scrollY }, '', window.location.href)
    const restoreRoute = (event: PopStateEvent) => {
      const parsed = routeFromLocation()
      const route = typeof event.state?.route === 'string' && knownPages.has(event.state.route) ? event.state.route : parsed.page
      // A tree route also carries its selected Starting Person. Dropping that
      // value on Back changed the tree's fit key and made its saved canvas look
      // stale, so it was fitted from scratch instead of restored.
      const person = route === 'family-profile' || route === 'family-tree' ? String(event.state?.person ?? parsed.person) : ''
      if (route === 'family-tree') {
        try { window.sessionStorage.setItem('todd-family-tree-restore-canvas', '1') } catch { /* Canvas restoration is an enhancement. */ }
      }
      setCurrent(route); setSelectedPersonId(person)
      const targetScroll = Number(event.state?.scrollY ?? 0)
      requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo({ top: targetScroll, behavior: 'instant' })))
    }
    window.addEventListener('popstate', restoreRoute)
    return () => { window.removeEventListener('popstate', restoreRoute); window.history.scrollRestoration = previousRestoration }
  }, [])

  useEffect(() => {
    if (!client || !membership) return
    let cancelled = false
    void Promise.all([
      client.from('family_settings').select('site_title,site_subtitle,hero_image_path,appearance').eq('family_id', membership.family_id).maybeSingle(),
      client.from('family_feature_settings').select('feature_key,enabled').eq('family_id', membership.family_id),
    ]).then(([settingsResult, featuresResult]) => {
      if (cancelled) return
      if (settingsResult.error || featuresResult.error) { setSettingsError(true); setSettingsReady(true); return }
      if (settingsResult.data) setAppearance({ ...settingsResult.data, site_title: SITE_BRAND_NAME, site_subtitle: SITE_BRAND_SUBTITLE, appearance: settingsResult.data.appearance ?? {} } as Appearance)
      const mapped = Object.fromEntries((featuresResult.data ?? []).map((entry) => [entry.feature_key, entry.enabled])) as Record<string, boolean>
      setFeatureSettings((currentSettings) => ({ ...currentSettings, ...mapped }))
      setSettingsReady(true)
    })
    return () => { cancelled = true }
  }, [client, membership?.family_id])

  useEffect(() => {
    if (settingsReady && current === 'family-tree' && appearance.appearance.default_tree_person_id) {
      setSelectedPersonId(appearance.appearance.default_tree_person_id)
    }
  }, [settingsReady, current, appearance.appearance.default_tree_person_id])

  useLayoutEffect(() => {
    if (!settingsReady || !membership || !user) return
    let alreadySeen = false
    try { alreadySeen = window.sessionStorage.getItem(welcomeSessionKey) === 'seen' } catch { /* A blocked session store only affects once-per-tab persistence. */ }
    setShowWelcome(appearance.appearance?.welcome_enabled !== false && !alreadySeen)
  }, [settingsReady, membership?.family_id, user?.id])

  function enterFamilySite() {
    try { window.sessionStorage.setItem(welcomeSessionKey, 'seen') } catch { /* Continue into the archive if session storage is unavailable. */ }
    setShowWelcome(false)
  }

  function signOutAndResetWelcome() {
    try { window.sessionStorage.removeItem(welcomeSessionKey); window.sessionStorage.removeItem('todd-family-view-as') } catch { /* Sign out remains available if session storage is unavailable. */ }
    void signOut()
  }

  const isAdmin = actualRole === 'administrator' && effectiveRole === 'administrator'
  const availableFeatures = features.map((feature) => ({ ...feature, enabled: feature.id === 'home' || (feature.id === 'administration' ? isAdmin : featureSettings[feature.id] ?? feature.enabled) }))
  useEffect(() => {
    // Individual profiles are a parameterized application route, not a registry feature.
    // Treating it as an unavailable feature desynchronizes URL and view, so Back can
    // land on a blank/stale page after opening a person from the tree or map.
    if (settingsReady && current !== 'home' && current !== 'family-profile' && !availableFeatures.some((feature) => feature.id === current && feature.enabled)) setCurrent('home')
  }, [featureSettings, isAdmin, settingsReady, current])
  const navigate = (id: string, personId?: string) => {
    if (id === 'administration' && !isAdmin) return
    if (id !== 'home' && id !== 'family-profile' && !availableFeatures.some((feature) => feature.id === id && feature.enabled)) return
    const targetPerson = id === 'family-profile' ? personId ?? selectedPersonId : ''
    window.history.replaceState({ ...(window.history.state ?? {}), toddFamily: true, route: current, person: selectedPersonId, scrollY: window.scrollY }, '', window.location.href)
    window.history.pushState({ toddFamily: true, route: id, person: targetPerson, previousRoute: current, scrollY: 0 }, '', routeUrl(id, targetPerson))
    setCurrent(id)
    if (id === 'family-tree') setSelectedPersonId(appearance.appearance.default_tree_person_id ?? '')
    if (id === 'family-profile') setSelectedPersonId(targetPerson)
    if (id !== 'photo-albums' && id !== 'home-movies') setSelectedMediaQueueIds([])
    if (id !== 'family-profile') requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  }

  const openProfile = (id: string) => navigate('family-profile', id)

  function updateFeature(key: string, enabled: boolean) { setFeatureSettings((value) => ({ ...value, [key]: enabled })) }

  return <div className={`app-shell ${sidebarExpanded ? 'sidebar-expanded' : 'sidebar-collapsed'} ${mobileSidebarOpen ? 'mobile-sidebar-open' : ''}`}>
    <div className="tartan-rule" aria-hidden="true" />
    {previewRole && <div className="view-as-banner" role="status"><span>Previewing as <strong>{previewRole === 'administrator' ? 'Administrator' : previewRole === 'family_member' ? 'Family member' : 'Read-only viewer'}</strong></span><button type="button" onClick={() => setPreviewRole(null)}>Return to Administrator</button></div>}
    <header className="site-header">
      <button type="button" className="sidebar-toggle" aria-label={smallViewport ? (mobileSidebarOpen ? 'Close navigation menu' : 'Open navigation menu') : (sidebarExpanded ? 'Collapse navigation sidebar' : 'Expand navigation sidebar')} aria-expanded={smallViewport ? mobileSidebarOpen : sidebarExpanded} aria-controls="site-nav" onClick={() => { if (smallViewport) setMobileSidebarOpen((open) => !open); else setSidebarExpanded((expanded) => !expanded) }}><span aria-hidden="true">☰</span></button>
      <button className="brand" onClick={() => navigate('home')} aria-label={`${SITE_BRAND_NAME} home`}><FamilyTreeLogo className="brand-tree-logo" /><span className="brand-text"><strong>{SITE_BRAND_NAME}</strong><small>{SITE_BRAND_SUBTITLE}</small></span></button>
      <div className="header-actions">{actualRole === 'administrator' && <label className="view-as-select">View as<select aria-label="View website as" value={previewRole ?? 'administrator'} onChange={(event) => setPreviewRole(event.target.value === 'administrator' ? 'administrator' : event.target.value as FamilyRole)}><option value="administrator">Administrator</option><option value="family_member">Family member</option><option value="read_only">Read-only viewer</option></select></label>}<span className="prototype-pill"><span />{effectiveRole.replaceAll('_', ' ')}</span><span className="account-email">{user?.email}</span><button className="logout-button" onClick={signOutAndResetWelcome}>Sign out</button></div>
    </header>
    <div className="site-layout">
    <Navigation current={current} onNavigate={navigate} items={availableFeatures} collapsed={!sidebarExpanded} mobileOpen={mobileSidebarOpen} onCloseMobile={() => setMobileSidebarOpen(false)} />
    <div className="site-main-column">
    {settingsError && <p className="private-error" role="status">Family appearance and section settings could not be loaded. Database access is restricted until settings are available.</p>}
    <main><Suspense fallback={<div className="private-loading">Opening this part of the family archive…</div>}>{!settingsReady ? <div className="private-loading">Loading your family archive preferences…</div> : current === 'home' ? <Home onNavigate={navigate} items={availableFeatures} appearance={appearance} /> : current === 'family-tree' ? <FamilyArchive view="tree" onNavigate={navigate} selectedPersonId={selectedPersonId} onPersonSelect={setSelectedPersonId} onOpenProfile={openProfile} onOpenMedia={(id, queueIds) => { setSelectedMediaId(id); setSelectedMediaQueueIds(queueIds ?? []); navigate('photo-albums') }} /> : current === 'family-members' ? <FamilyArchive view="directory" onNavigate={navigate} selectedPersonId={selectedPersonId} onPersonSelect={setSelectedPersonId} onOpenProfile={openProfile} onOpenMedia={(id, queueIds) => { setSelectedMediaId(id); setSelectedMediaQueueIds(queueIds ?? []); navigate('photo-albums') }} /> : current === 'family-map' ? <FamilyMap onPersonSelect={openProfile} /> : current === 'family-statistics' ? <FamilyStatistics onNavigate={navigate} onOpenProfile={openProfile} /> : current === 'timeline' ? <Timeline onNavigate={navigate} onOpenProfile={openProfile} onOpenMedia={(id) => { setSelectedMediaId(id); setSelectedMediaQueueIds([]); navigate('photo-albums') }} /> : current === 'family-stories' ? <FamilyStories onOpenProfile={openProfile} /> : current === 'family-profile' ? <FamilyArchive view="profile" onNavigate={navigate} selectedPersonId={selectedPersonId} onPersonSelect={setSelectedPersonId} onOpenProfile={openProfile} onOpenMedia={(id, queueIds) => { setSelectedMediaId(id); setSelectedMediaQueueIds(queueIds ?? []); navigate('photo-albums') }} /> : current === 'photo-albums' || current === 'home-movies' ? <MediaLibrary key={current} initialType={current === 'home-movies' ? 'video' : 'all'} initialMediaId={selectedMediaId} initialPhotoQueueIds={selectedMediaQueueIds} onInitialMediaOpened={() => setSelectedMediaId('')} canDownload={effectiveRole !== 'read_only'} onPersonClick={(id: string) => openProfile(id)} /> : current === 'noticeboard' ? <Noticeboard onNavigate={navigate} /> : current === 'archive-contributions' ? <ArchiveContributions /> : current === 'family-member-requests' ? <FamilyMemberRequests /> : current === 'administration' ? isAdmin ? <ProtectedRoute role="administrator"><Administration appearance={appearance} onAppearanceChange={setAppearance} featureSettings={featureSettings} onFeatureSettingsChange={updateFeature} onReviewPerson={openProfile} /></ProtectedRoute> : <Home onNavigate={navigate} items={availableFeatures} appearance={appearance} /> : current === 'family-history' ? <FamilyHistory onHome={() => navigate('home')} onPersonSelect={openProfile} /> : <FeaturePage id={current} onHome={() => navigate('home')} />}</Suspense></main>
    <footer className="site-footer"><button className="footer-brand" onClick={() => navigate('home')}>{SITE_BRAND_NAME}</button><p>{SITE_BRAND_SUBTITLE}</p><small>Private archive · Access verified for each session</small></footer>
    </div>
    </div>
    {showWelcome && <WelcomeScreen mediaIds={appearance.appearance?.welcome_media_ids} music={appearance.appearance} onEnter={enterFamilySite} />}
    <span className="sr-only" aria-live="polite">Signed in as {user?.email ?? ''}</span>
  </div>
}
