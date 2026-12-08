import { useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { features, type Feature } from '../data/features'

type Props = {
  current: string
  onNavigate: (id: string) => void
  items?: Feature[]
  collapsed: boolean
  mobileOpen: boolean
  onCloseMobile: () => void
}

export function Navigation({ current, onNavigate, items = features, collapsed, mobileOpen, onCloseMobile }: Props) {
  const {client,membership,user}=useAuth()
  const [unread,setUnread]=useState(0)
  useEffect(()=>{
    if(!client||!membership?.family_id||!user)return
    let lastRead='1970-01-01T00:00:00.000Z'
    let alive=true
    const refresh=async()=>{
      const state=await client.from('family_notice_read_state').select('last_read_at').eq('family_id',membership.family_id).eq('user_id',user.id).maybeSingle()
      if(state.error)return
      if(!state.data){const now=new Date().toISOString();await client.from('family_notice_read_state').upsert({family_id:membership.family_id,user_id:user.id,last_read_at:now});lastRead=now}
      else lastRead=state.data.last_read_at
      if(current==='noticeboard'){const now=new Date().toISOString();await client.from('family_notice_read_state').upsert({family_id:membership.family_id,user_id:user.id,last_read_at:now});lastRead=now}
      const result=await client.from('family_notice_posts').select('id',{count:'exact',head:true}).eq('family_id',membership.family_id).eq('post_type','discussion').eq('category','message').is('deleted_at',null).gt('created_at',lastRead).neq('author_user_id',user.id)
      if(alive)setUnread(current==='noticeboard'?0:result.count??0)
    }
    void refresh()
    const channel=client.channel(`noticeboard-unread-${membership.family_id}-${user.id}`).on('postgres_changes',{event:'INSERT',schema:'public',table:'family_notice_posts',filter:`family_id=eq.${membership.family_id}`},()=>void refresh()).subscribe()
    return()=>{alive=false;void client.removeChannel(channel)}
  },[client,membership?.family_id,user?.id,current])
  return <>
    {mobileOpen && <button type="button" className="sidebar-scrim" aria-label="Close navigation menu" onClick={onCloseMobile} />}
    <nav id="site-nav" className={`site-nav ${collapsed ? 'is-collapsed' : ''} ${mobileOpen ? 'is-mobile-open' : ''}`} aria-label="Main navigation" aria-hidden={collapsed && !mobileOpen}>
      {items.filter((feature) => feature.enabled).map((feature) => <button key={feature.id} title={collapsed ? feature.label : undefined} aria-current={current === feature.id ? 'page' : undefined} className={`nav-link ${current === feature.id ? 'active' : ''}`} onClick={() => { onNavigate(feature.id); onCloseMobile() }}>
        <span className="nav-icon" aria-hidden="true">{feature.icon}</span><span className="nav-label">{feature.label}</span>{feature.id==='noticeboard'&&unread>0&&<span className="nav-unread-count" aria-label={`${unread} unread messages`}>{unread>99?'99+':unread}</span>}
      </button>)}
    </nav>
  </>
}
