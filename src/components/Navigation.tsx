import { features, type Feature } from '../data/features'
import { SITE_BRAND_NAME } from '../data/branding'
import { FamilyTreeLogo } from './FamilyTreeLogo'

type Props = {
  current: string
  onNavigate: (id: string) => void
  items?: Feature[]
  collapsed: boolean
  mobileOpen: boolean
  onCloseMobile: () => void
}

export function Navigation({ current, onNavigate, items = features, collapsed, mobileOpen, onCloseMobile }: Props) {
  return <>
    {mobileOpen && <button type="button" className="sidebar-scrim" aria-label="Close navigation menu" onClick={onCloseMobile} />}
    <nav id="site-nav" className={`site-nav ${collapsed ? 'is-collapsed' : ''} ${mobileOpen ? 'is-mobile-open' : ''}`} aria-label="Main navigation" aria-hidden={collapsed && !mobileOpen}>
      <div className="nav-brand"><FamilyTreeLogo className="nav-brand-logo" /><span>{SITE_BRAND_NAME}</span></div>
      {items.filter((feature) => feature.enabled).map((feature) => <button key={feature.id} title={collapsed ? feature.label : undefined} aria-current={current === feature.id ? 'page' : undefined} className={`nav-link ${current === feature.id ? 'active' : ''}`} onClick={() => { onNavigate(feature.id); onCloseMobile() }}>
        <span className="nav-icon" aria-hidden="true">{feature.icon}</span><span className="nav-label">{feature.label}</span>
      </button>)}
    </nav>
  </>
}
