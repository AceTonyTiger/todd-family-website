import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { createFamilyMediaPreviewUrls, downloadFamilyMediaBlob } from '../lib/privateMedia'
import { localArchiveSyncEnabled } from '../lib/localArchiveSync'
import { SITE_BRAND_NAME, SITE_BRAND_SUBTITLE } from '../data/branding'
import { FamilyTreeLogo } from './FamilyTreeLogo'

type WelcomePhoto = { id: string; title: string; url?: string; ratio?: number }
type FloatingMemory = { token: number; photoId: string; left: number; top: number; size: number; ratioHint: number; duration: number; delay: number; opacity: number; rotation: number; driftX: number; driftY: number }

function shuffle(ids: string[]) {
  const result = [...ids]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1))
    ;[result[index], result[other]] = [result[other], result[index]]
  }
  return result
}

type WelcomeMusicSettings = { welcome_music_enabled?: boolean; welcome_music_media_id?: string; welcome_music_volume?: number }

export function WelcomeScreen({ mediaIds, music, onEnter }: { mediaIds?: string[]; music?: WelcomeMusicSettings; onEnter: () => void }) {
  const { client, membership } = useAuth()
  const [photos, setPhotos] = useState<WelcomePhoto[]>([])
  const [memories, setMemories] = useState<FloatingMemory[]>([])
  const [leaving, setLeaving] = useState(false)
  const [musicUrl, setMusicUrl] = useState('')
  const [musicBlocked, setMusicBlocked] = useState(false)
  const [musicMuted, setMusicMuted] = useState(false)
  const [musicPlaying, setMusicPlaying] = useState(false)
  const audioRef = useRef<HTMLAudioElement>(null)
  const enteredRef = useRef(false)
  const startedRef = useRef(false)
  const photoOrderRef = useRef<string[]>([])
  const photoTitlesRef = useRef(new Map<string, string>())
  const readyPhotoIdsRef = useRef<string[]>([])
  const photoCursorRef = useRef(0)
  const batchCursorRef = useRef(0)
  const memoriesRef = useRef<FloatingMemory[]>([])
  const tokenRef = useRef(0)
  const familyId = membership?.family_id
  const volume = Math.max(0, Math.min(1, music?.welcome_music_volume ?? 0.3))
  const localMusicEnabled = localArchiveSyncEnabled()

  useEffect(() => {
    const mediaId = music?.welcome_music_media_id
    if (!localMusicEnabled || !client || !familyId || music?.welcome_music_enabled !== true || !mediaId) { setMusicUrl(''); return }
    let active = true
    let objectUrl = ''
    void downloadFamilyMediaBlob(client, familyId, mediaId).then((blob) => {
      if (!active) return
      objectUrl = URL.createObjectURL(blob)
      setMusicUrl(objectUrl)
    }).catch(() => { if (active) setMusicUrl('') })
    return () => {
      active = false
      const audio = audioRef.current
      if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load() }
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [client, familyId, localMusicEnabled, music?.welcome_music_enabled, music?.welcome_music_media_id])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !musicUrl || leaving) return
    audio.loop = true
    audio.volume = volume
    audio.muted = false
    setMusicMuted(false)
    void audio.play().then(() => { setMusicBlocked(false); setMusicPlaying(true) }).catch(() => { setMusicBlocked(true); setMusicPlaying(false) })
  }, [musicUrl, volume, leaving])

  useEffect(() => {
    const audio = audioRef.current
    if (!leaving || !audio || audio.paused) return
    const startVolume = audio.volume
    const startedAt = performance.now()
    let frame = 0
    const fade = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / 700)
      audio.volume = startVolume * (1 - progress)
      if (progress < 1) frame = requestAnimationFrame(fade)
      else { audio.pause(); setMusicPlaying(false) }
    }
    frame = requestAnimationFrame(fade)
    return () => cancelAnimationFrame(frame)
  }, [leaving])

  useEffect(() => {
    if (!client || !familyId) return
    let active = true
    let photoIds: string[] = []
    let renewal = 0
    const activeImages = new Set<HTMLImageElement>()
    const load = async (initial = false) => {
      if (initial) {
        const { data, error } = await client.from('family_media_references')
          .select('id,title,media_kind')
          .eq('family_id', familyId)
          .eq('media_kind', 'photo')
          .order('captured_date', { ascending: true, nullsFirst: true })
          .order('title')
        if (!active || error) return
        const available = data ?? []
        const availableIds = new Set(available.map((photo) => photo.id))
        photoIds = mediaIds === undefined ? available.map((photo) => photo.id) : mediaIds.filter((id) => availableIds.has(id))
        photoTitlesRef.current = new Map(available.map((photo) => [photo.id, photo.title || 'Family photograph']))
        if (!photoIds.length) { setPhotos([]); return }
        photoOrderRef.current = shuffle(photoIds)
        batchCursorRef.current = 0
        const loadBatch = async (size: number) => {
          const ids = Array.from({ length: Math.min(size, photoOrderRef.current.length) }, (_, offset) => photoOrderRef.current[(batchCursorRef.current + offset) % photoOrderRef.current.length])
          batchCursorRef.current = (batchCursorRef.current + ids.length) % photoOrderRef.current.length
          const previews = await createFamilyMediaPreviewUrls(client, familyId, ids)
          const batch = ids.flatMap((id) => {
            const url = previews.thumbnailUrls[id] ?? previews.originalUrls[id]
            return url ? [{ id, title: photoTitlesRef.current.get(id) ?? 'Family photograph', url }] : []
          })
          const decoded: Array<WelcomePhoto | null> = await Promise.all(batch.map(async (photo) => {
            const image = new Image()
            activeImages.add(image)
            image.decoding = 'async'
            image.fetchPriority = 'low'
            image.src = photo.url!
            try { await image.decode() } catch { /* Omit unreadable previews from the moving collection. */ }
            activeImages.delete(image)
            return image.naturalWidth > 0 ? { ...photo, ratio: image.naturalWidth / image.naturalHeight } : null
          }))
          return decoded.filter((photo): photo is WelcomePhoto => photo !== null)
        }
        try {
          const first = await loadBatch(10)
          if (active) {
            readyPhotoIdsRef.current = first.map((photo) => photo.id)
            setPhotos(first)
            photoCursorRef.current = 0
            startedRef.current = true
            const initial = Array.from({ length: Math.min(10, first.length) }, () => createMemory(true)).filter((memory): memory is FloatingMemory => Boolean(memory))
            memoriesRef.current = initial
            setMemories(initial)
          }
          const rotateBatch = async () => {
            if (!active) return
            try {
              const next = await loadBatch(8)
              if (active && next.length) {
                const activeIds = new Set(memoriesRef.current.map((memory) => memory.photoId))
                readyPhotoIdsRef.current = next.map((photo) => photo.id)
                photoCursorRef.current = 0
                setPhotos((current) => [...current.filter((photo) => activeIds.has(photo.id)), ...next.filter((photo) => !activeIds.has(photo.id))])
              }
            } catch { /* Current set stays visible if a later signed preview wave fails. */ }
            if (active) renewal = window.setTimeout(() => { void rotateBatch() }, 18_000)
          }
          if (active) renewal = window.setTimeout(() => { void rotateBatch() }, 18_000)
        } catch { if (active) setPhotos([]) }
        return
      }
      // The montage renews a small rotating set of short-lived preview URLs instead of
      // repeatedly signing and downloading the entire family photo collection.
    }
    void load(true)
    return () => { active = false; window.clearTimeout(renewal); for (const image of activeImages) image.src = ''; activeImages.clear() }
  }, [client, familyId, mediaIds])

  function createMemory(firstAppearance = false): FloatingMemory | null {
    const order = readyPhotoIdsRef.current
    if (!order.length) return null
    const photoId = order[photoCursorRef.current % order.length]
    photoCursorRef.current += 1
    const width = window.innerWidth
    const height = window.innerHeight
    const minimumSize = Math.max(58, Math.min(112, width * .18))
    const maximumSize = Math.max(minimumSize, Math.min(190, width * .25))
    const size = minimumSize + Math.random() * (maximumSize - minimumSize)
    const ratioHint = Math.random() < .38 ? .68 + Math.random() * .15 : 1.15 + Math.random() * .45
    const renderedWidth = Math.min(size, Math.min(210, height * .25) * ratioHint)
    const renderedHeight = renderedWidth / ratioHint
    const leftLimit = Math.max(2, 98 - renderedWidth / width * 100)
    const topLimit = Math.max(2, 98 - renderedHeight / height * 100)
    const duration = 4 + Math.random() * 3
    const initialPhase = .28 + Math.random() * .34
    return {
      token: ++tokenRef.current,
      photoId,
      left: 2 + Math.random() * Math.max(1, leftLimit - 2),
      top: 2 + Math.random() * Math.max(1, topLimit - 2),
      size,
      ratioHint,
      duration,
      delay: firstAppearance ? -duration * initialPhase : 0,
      opacity: .42 + Math.random() * .28,
      rotation: (Math.random() - .5) * 13,
      driftX: (Math.random() - .5) * 300,
      driftY: (Math.random() - .5) * 270,
    }
  }

  function replaceMemory(token: number) {
    const next = createMemory()
    if (!next) return
    memoriesRef.current = memoriesRef.current.map((memory) => memory.token === token ? next : memory)
    setMemories(memoriesRef.current)
    const keep = new Set([...memoriesRef.current.map((memory) => memory.photoId), ...readyPhotoIdsRef.current])
    setPhotos((current) => current.filter((photo) => keep.has(photo.id)))
  }

  useEffect(() => {
    if (!leaving || enteredRef.current) return
    const timer = window.setTimeout(() => { enteredRef.current = true; onEnter() }, 760)
    return () => window.clearTimeout(timer)
  }, [leaving, onEnter])

  function enter() { if (!leaving) setLeaving(true) }
  function onScreenClick(event: MouseEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest('.welcome-sound-toggle')) return
    enter()
  }
  function toggleSound(event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation()
    const audio = audioRef.current
    if (!audio) return
    if (musicBlocked || !musicPlaying) {
      audio.muted = false
      audio.volume = volume
      void audio.play().then(() => { setMusicBlocked(false); setMusicMuted(false); setMusicPlaying(true) }).catch(() => { setMusicBlocked(true); setMusicPlaying(false) })
      return
    }
    const nextMuted = !audio.muted
    audio.muted = nextMuted
    setMusicMuted(nextMuted)
  }
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest('button')) return
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); enter() }
  }

  return <main className={`family-welcome${leaving ? ' is-leaving' : ''}`} tabIndex={0} aria-label={`Click anywhere to enter ${SITE_BRAND_NAME}`} onClick={onScreenClick} onKeyDown={onKeyDown}>
    <div className="welcome-montage" aria-hidden="true">
      {memories.map((memory) => {
        const photo = photos.find((item) => item.id === memory.photoId)
        if (!photo?.url) return null
        const ratio = photo.ratio ?? memory.ratioHint
        const maxHeight = Math.min(210, window.innerHeight * .25)
        const width = Math.min(memory.size, maxHeight * ratio)
        const height = width / ratio
        const left = Math.min(memory.left, Math.max(1, 99 - width / window.innerWidth * 100))
        const top = Math.min(memory.top, Math.max(1, 99 - height / window.innerHeight * 100))
        const style = {
          left: `${left}%`, top: `${top}%`, width: `${width}px`, aspectRatio: `${ratio}`,
          animationDuration: `${memory.duration}s`, animationDelay: `${memory.delay}s`,
          '--memory-opacity': memory.opacity, '--memory-rotation': `${memory.rotation}deg`,
          '--memory-drift-x': `${memory.driftX}px`, '--memory-drift-y': `${memory.driftY}px`,
          '--memory-start-x': `${memory.driftX * -.45}px`, '--memory-start-y': `${memory.driftY * -.45}px`,
          '--memory-end-x': `${memory.driftX * .65}px`, '--memory-end-y': `${memory.driftY * .65}px`,
        } as CSSProperties
        return <div className="welcome-photo-float" key={memory.token} style={style} onAnimationEnd={() => replaceMemory(memory.token)}>
          <img src={photo.url} alt="" title={photo.title} loading="eager" decoding="async" />
        </div>
      })}
    </div>
    <div className="welcome-shade" aria-hidden="true" />
    {localMusicEnabled && music?.welcome_music_enabled && music.welcome_music_media_id && musicUrl && <>
      <audio ref={audioRef} className="welcome-music-audio" src={musicUrl} loop preload="auto" onPlay={() => setMusicPlaying(true)} onPause={() => setMusicPlaying(false)} />
      <button type="button" className="welcome-sound-toggle" aria-pressed={musicPlaying && !musicMuted} aria-label={musicBlocked && !musicPlaying ? 'Enable welcome music' : musicMuted ? 'Unmute welcome music' : 'Mute welcome music'} onClick={toggleSound}>
        <span aria-hidden="true">{musicMuted || musicBlocked ? '♫̸' : '♫'}</span>{musicBlocked && !musicPlaying && <span>Enable sound</span>}
      </button>
    </>}
    <div className="family-welcome-copy" aria-live="off">
      <FamilyTreeLogo className="welcome-tree-logo" />
      <h1>{SITE_BRAND_NAME}</h1>
      <p className="welcome-subtitle">{SITE_BRAND_SUBTITLE}</p>
      <p className="welcome-motto">Yesterday's memories. Today's moments. Tomorrow's history.</p>
      <span className="welcome-invitation">Click anywhere to enter</span>
    </div>
  </main>
}
