import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { demoMediaAlbums, demoMediaItems, demoMediaPeople, type MediaAlbum, type MediaItem, type MediaKind } from '../data/mediaDemo'
import './media-library.css'
import type { LocalArchiveSyncSummary } from '../lib/localArchiveSync'
import { formatArchiveSyncSummary, localArchiveSyncEnabled } from '../lib/localArchiveSync'
import { googleDrivePreviewUrl, isAllowedEditedVideoPreview, MAX_PRIVATE_VIDEO_PREVIEW_BYTES, validateExternalVideoUrl } from '../lib/externalVideoLink'

type LibraryView = 'grid' | 'list'
type MediaSort = 'newest' | 'oldest' | 'recent' | 'alphabetical'
type LoadState = 'loading' | 'error' | 'ready'
export type ArchiveMediaData = {
  items: MediaItem[]
  albums: MediaAlbum[]
  people: Array<{ id: string; name: string; searchNames: string[]; birthYear?: number | null }>
  events: Array<{ id: string; title: string; type: string; dateLabel: string }>
  locations: Array<{ id: string; label: string; placeText: string }>
  reviews: Array<{ id: string; tag: string; type: string; candidates: number; candidateIds: string[]; mediaId: string; status: 'needs_review' | 'resolved' | 'ignored'; matchedPersonId?: string | null }>
  canEdit: boolean
  onSync: () => Promise<LocalArchiveSyncSummary>
  onSyncVideos?: () => Promise<LocalArchiveSyncSummary>
  onPersonClick: (id: string) => void
  onUpdate: (id: string, patch: { title: string; description: string; story: string; dateText: string; dateValue: string; datePrecision: string; locationId?: string; externalVideoUrl?: string; sensitivity?: string }) => Promise<void>
  onTogglePerson: (mediaId: string, personId: string, selected: boolean) => Promise<void>
  onToggleEvent: (mediaId: string, eventId: string, selected: boolean) => Promise<void>
  onSetUnidentified: (mediaId: string, selected: boolean) => Promise<void>
  onSetProfilePicture: (mediaId: string, personId: string) => Promise<void>
  onCreateAlbum: (title: string, description: string) => Promise<MediaAlbum>
  onAssignAlbum: (mediaId: string, albumId: string) => Promise<void>
  onResolveTag: (reviewId: string, reviewType: 'person' | 'event' | 'location', targetId: string) => Promise<void>
  onIgnoreTag: (reviewId: string) => Promise<void>
  onRefreshPreview: (mediaId: string) => Promise<string>
  onRefreshOriginal: (mediaId: string) => Promise<string>
  onUploadMedia?: (input: { files: File[]; title: string; description: string; dateValue: string; dateText: string; datePrecision: string; locationId: string; personIds: string[]; albumId: string; onProgress: (complete: number, total: number, filename: string) => void }) => Promise<{ items: MediaItem[]; duplicates: string[] }>
  onCreateExternalVideo?: (input: { title: string; description: string; externalVideoUrl: string; dateValue: string; dateText: string; datePrecision: string; locationId: string; personIds: string[]; thumbnailMediaId: string; finderTags: string; thumbnailFile?: File; sourceVideoFile?: File; previewFile?: File; sensitivity: string }) => Promise<MediaItem>
}
type Props = {
  initialType?: MediaKind | 'all'
  initialMediaId?: string
  initialPhotoQueueIds?: string[]
  onInitialMediaOpened?: () => void
  loadState?: LoadState
  errorMessage?: string
  onRetry?: () => void
  items?: MediaItem[]
  canDownload?: boolean
  archive?: ArchiveMediaData
}

const kindLabel: Record<MediaKind, string> = { photo: 'Photograph', video: 'Video', audio: 'Audio' }
const kindIcon: Record<MediaKind, string> = { photo: '▧', video: '▷', audio: '♫' }

function originalSource(item: MediaItem) {
  return item.kind === 'video' ? item.videoSrc : item.kind === 'audio' ? item.audioSrc : item.image
}

function downloadFilename(item: MediaItem) {
  const slug = item.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sample-media'
  const extension = item.kind === 'video' ? 'webm' : item.kind === 'audio' ? 'wav' : item.image.split('.').pop()?.split('?')[0] ?? 'jpg'
  return `${slug}.${extension}`
}

function dateFacet(item: MediaItem) {
  if (item.datePrecision === 'unknown') return 'unknown'
  if (item.datePrecision === 'approximate') return 'approximate'
  return item.year ? `decade:${Math.floor(item.year / 10) * 10}` : 'unknown'
}

export async function makeLocalVideoThumbnail(file: File): Promise<File> {
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true; video.preload = 'metadata'; video.src = url
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('timeout')), 15000)
      video.onloadedmetadata = () => {
        const frameTime = Number.isFinite(video.duration) && video.duration > 1 ? Math.min(1, video.duration / 2) : 0
        if (frameTime === 0) { window.clearTimeout(timer); resolve(); return }
        video.onseeked = () => { window.clearTimeout(timer); resolve() }
        video.currentTime = frameTime
      }
      video.onerror = () => { window.clearTimeout(timer); reject(new Error('decode')) }
    })
    if (!video.videoWidth || !video.videoHeight) throw new Error('frame')
    const scale = Math.min(1, 640 / video.videoWidth)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale)
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86))
    if (!blob || blob.type !== 'image/jpeg' || blob.size < 4) throw new Error('encode')
    const signature = new Uint8Array(await blob.slice(0, 3).arrayBuffer())
    if (signature[0] !== 0xff || signature[1] !== 0xd8 || signature[2] !== 0xff) throw new Error('encode')
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}-thumbnail.jpg`, { type: 'image/jpeg' })
  } finally {
    video.pause(); video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url)
  }
}

export async function makeImageThumbnail(file: File): Promise<File> {
  const url = URL.createObjectURL(file)
  const image = new Image()
  try {
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('decode')); image.src = url })
    const scale = Math.min(1, 640 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('canvas')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86))
    if (!blob || blob.type !== 'image/jpeg' || blob.size < 4) throw new Error('encode')
    const signature = new Uint8Array(await blob.slice(0, 3).arrayBuffer())
    if (signature[0] !== 0xff || signature[1] !== 0xd8 || signature[2] !== 0xff) throw new Error('encode')
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}-thumbnail.jpg`, { type: 'image/jpeg' })
  } finally { URL.revokeObjectURL(url) }
}

export function MediaLibrary({ initialType = 'all', initialMediaId = '', initialPhotoQueueIds = [], onInitialMediaOpened, loadState = 'ready', errorMessage = 'The media library could not be loaded.', onRetry, items = demoMediaItems, canDownload = true, archive }: Props) {
  const [media, setMedia] = useState(items)
  const [albums, setAlbums] = useState<MediaAlbum[]>(archive?.albums ?? demoMediaAlbums)
  const [view, setView] = useState<LibraryView>('grid')
  const [selectedType, setSelectedType] = useState<MediaKind | 'all'>(initialType)
  const [photoTagFilter, setPhotoTagFilter] = useState<'all'|'tagged'|'partial'|'untagged'>('all')
  const [bulkSelected, setBulkSelected] = useState<string[]>([])
  const [bulkPersonId, setBulkPersonId] = useState('')
  const [bulkStatus, setBulkStatus] = useState('')
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncSummary, setSyncSummary] = useState('')
  const [syncError, setSyncError] = useState('')
  const [albumFilter, setAlbumFilter] = useState('all')
  const [memberFilter, setMemberFilter] = useState('all')
  const [dateFilter, setDateFilter] = useState('all')
  const [locationFilter, setLocationFilter] = useState('all')
  const [sortOrder, setSortOrder] = useState<MediaSort>('newest')
  const [search, setSearch] = useState('')
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [viewerError, setViewerError] = useState(false)
  const [viewerOriginalUrl, setViewerOriginalUrl] = useState<string | null>(null)
  const [viewerRetry, setViewerRetry] = useState(0)
  const [slideshowPlaying, setSlideshowPlaying] = useState(false)
  const [viewerFullscreen, setViewerFullscreen] = useState(false)
  const [showAlbumForm, setShowAlbumForm] = useState(false)
  const [albumTitle, setAlbumTitle] = useState('')
  const [albumDescription, setAlbumDescription] = useState('')
  const [albumError, setAlbumError] = useState('')
  const [editTitle, setEditTitle] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [editStory, setEditStory] = useState('')
  const [editDate, setEditDate] = useState('')
  const [editDateValue, setEditDateValue] = useState('')
  const [editPrecision, setEditPrecision] = useState('unknown')
  const [editLocation, setEditLocation] = useState('')
  const [editExternalVideoUrl, setEditExternalVideoUrl] = useState('')
  const [editSensitivity, setEditSensitivity] = useState('sensitive')
  const [showExternalVideoForm, setShowExternalVideoForm] = useState(false)
  const [showUploadForm, setShowUploadForm] = useState(false)
  const [uploadFiles, setUploadFiles] = useState<File[]>([])
  const [uploadPreviews, setUploadPreviews] = useState<string[]>([])
  const [uploadTitle, setUploadTitle] = useState('')
  const [uploadDescription, setUploadDescription] = useState('')
  const [uploadDateValue, setUploadDateValue] = useState('')
  const [uploadDateText, setUploadDateText] = useState('')
  const [uploadDatePrecision, setUploadDatePrecision] = useState('unknown')
  const [uploadLocationId, setUploadLocationId] = useState('')
  const [uploadPersonIds, setUploadPersonIds] = useState<string[]>([])
  const [uploadAlbumId, setUploadAlbumId] = useState('')
  const [createUploadAlbum, setCreateUploadAlbum] = useState(false)
  const [uploadAlbumTitle, setUploadAlbumTitle] = useState('')
  const [uploadMemberSearch, setUploadMemberSearch] = useState('')
  const [uploadProgress, setUploadProgress] = useState('')
  const [uploadError, setUploadError] = useState('')
  const [uploadBusy, setUploadBusy] = useState(false)
  const [newVideo, setNewVideo] = useState({ title: '', description: '', externalVideoUrl: '', dateValue: '', dateText: '', datePrecision: 'unknown', locationId: '', personIds: [] as string[], thumbnailMediaId: '', finderTags: '', sensitivity: 'general' })
  const [newVideoPreview, setNewVideoPreview] = useState<File | undefined>()
  const [newVideoSource, setNewVideoSource] = useState<File | undefined>()
  const [newVideoThumbnail, setNewVideoThumbnail] = useState<File | undefined>()
  const [editStatus, setEditStatus] = useState('')
  const [editError, setEditError] = useState('')
  const [saving, setSaving] = useState(false)
  const [tagSearch, setTagSearch] = useState('')
  const [tagTargets, setTagTargets] = useState<Record<string, string>>({})
  const [expandedTagMediaId, setExpandedTagMediaId] = useState<string | null>(null)
  const [reviewLimit, setReviewLimit] = useState(40)
  const [reviewFilter, setReviewFilter] = useState<'unresolved' | 'partial' | 'completed'>('unresolved')
  const [reviewRows, setReviewRows] = useState(archive?.reviews ?? [])
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const viewerElementRef = useRef<HTMLElement>(null)
  const videoPlayerRef = useRef<HTMLVideoElement>(null)
  const audioPlayerRef = useRef<HTMLAudioElement>(null)
  const openRequestRef = useRef(0)
  const previewRefreshRef = useRef(new Set<string>())

  useEffect(() => {
    const urls = uploadFiles.map((file) => URL.createObjectURL(file))
    setUploadPreviews(urls)
    return () => urls.forEach((url) => URL.revokeObjectURL(url))
  }, [uploadFiles])

  const selectedMedia = useMemo(() => media.find((item) => item.id === selectedMediaId) ?? null, [media, selectedMediaId])

  useEffect(() => { setMedia(items); setAlbums(archive?.albums ?? demoMediaAlbums); setReviewRows(archive?.reviews ?? []) }, [items, archive?.albums, archive?.reviews])
  useEffect(() => {
    if (!initialMediaId || !items.some((item) => item.id === initialMediaId)) return
    setSelectedType('all'); setSearch(''); setMemberFilter('all'); setDateFilter('all'); setLocationFilter('all'); setAlbumFilter('all'); setPhotoTagFilter('all')
    openMedia(initialMediaId)
    onInitialMediaOpened?.()
  }, [initialMediaId, items, onInitialMediaOpened])
  useEffect(() => {
    if (!selectedMedia) return
    setEditTitle(selectedMedia.title); setEditDescription(selectedMedia.description); setEditStory(selectedMedia.story ?? '')
    setEditDate(selectedMedia.dateText ?? ''); setEditDateValue(selectedMedia.dateValue ?? ''); setEditPrecision(selectedMedia.datePrecision === 'unknown' ? 'unknown' : selectedMedia.datePrecision)
    setEditLocation(selectedMedia.locationId ?? ''); setEditStatus(''); setEditError('')
    setEditExternalVideoUrl(selectedMedia.externalVideoUrl ?? '')
    setEditSensitivity(selectedMedia.sensitivity ?? 'sensitive')
  }, [selectedMedia?.id])
  useEffect(() => {
    const player = videoPlayerRef.current
    const audio = audioPlayerRef.current
    return () => {
      if (player) {
        player.pause()
        player.removeAttribute('src')
        player.querySelectorAll('source').forEach((source) => source.removeAttribute('src'))
        player.load()
      }
      if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load() }
    }
  }, [selectedMedia?.id])

  function openMedia(id: string) {
    const request = ++openRequestRef.current
    setSelectedMediaId(id); setZoom(1); setViewerError(false); setViewerOriginalUrl(null)
    if (archive && media.find((item) => item.id === id)?.hasPrivateOriginal !== false) void archive.onRefreshOriginal(id).then((url) => {
      if (request !== openRequestRef.current) return
      const selected = media.find((item) => item.id === id)
      if (selected?.kind === 'photo') setViewerOriginalUrl(url)
      else setMedia((current) => current.map((item) => item.id === id ? { ...item, videoSrc: item.kind === 'video' ? url : item.videoSrc, audioSrc: item.kind === 'audio' ? url : item.audioSrc } : item))
      setViewerError(false)
    }).catch(() => { if (request === openRequestRef.current) setViewerError(true) })
  }
  async function refreshPreview(id: string) {
    if (!archive || previewRefreshRef.current.has(id)) return
    previewRefreshRef.current.add(id)
    try {
      const url = await archive.onRefreshPreview(id)
      setMedia((current) => current.map((item) => item.id === id ? { ...item, thumbnail: url } : item))
    } catch { /* Keep the initials/placeholder or browser error state if renewal is denied. */ }
  }
  function closeViewer() {
    const oldId = selectedMediaId
    openRequestRef.current++
    if (document.fullscreenElement === viewerElementRef.current) void document.exitFullscreen().catch(() => undefined)
    const video = videoPlayerRef.current
    if (video) { video.pause(); video.removeAttribute('src'); video.querySelectorAll('source').forEach((source) => source.removeAttribute('src')); video.load() }
    const audio = audioPlayerRef.current
    if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load() }
    setSelectedMediaId(null); setViewerOriginalUrl(null); setZoom(1); setViewerError(false); setSlideshowPlaying(false)
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-media-open-id="${oldId}"]`)?.focus())
  }
  function movePhoto(offset: number) {
    if (!selectedMedia || selectedMedia.kind !== 'photo' || photoQueue.length < 2) return
    const currentIndex = photoQueue.findIndex((item) => item.id === selectedMedia.id)
    const nextIndex = (currentIndex + offset + photoQueue.length) % photoQueue.length
    openMedia(photoQueue[nextIndex].id)
  }

  async function toggleViewerFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await viewerElementRef.current?.requestFullscreen()
    } catch { /* Fullscreen may be unavailable in an embedded browser. */ }
  }

  const decadeOptions = useMemo(() => Array.from(new Set(media.flatMap((item) => item.year ? [Math.floor(item.year / 10) * 10] : []))).sort((a, b) => a - b), [media])
  const locationOptions = useMemo(() => Array.from(new Set(media.map((item) => item.location))).sort(), [media])
  const filteredMedia = useMemo(() => {
    const query = search.trim().toLowerCase()
    return media.filter((item) => {
      const album = albums.find((entry) => entry.id === item.albumId)?.title ?? 'Unsorted'
      const searchable = [item.title, item.description, item.dateLabel, item.location, album, ...item.people].join(' ').toLowerCase()
      const matchesType = selectedType === 'all' || item.kind === selectedType
      const matchesAlbum = albumFilter === 'all' || (albumFilter === 'unsorted' ? !item.albumId : item.albumId === albumFilter)
      const matchesMember = memberFilter === 'all' || item.people.includes(memberFilter)
      const matchesDate = dateFilter === 'all' || dateFacet(item) === dateFilter
      const matchesLocation = locationFilter === 'all' || item.location === locationFilter
      const tagState = item.unidentified ? 'partial' : item.people.length ? 'tagged' : 'untagged'
      const matchesTags = selectedType !== 'photo' || photoTagFilter === 'all' || tagState === photoTagFilter
      return matchesType && matchesAlbum && matchesMember && matchesDate && matchesLocation && matchesTags && (!query || searchable.includes(query))
    })
  }, [albums, albumFilter, dateFilter, locationFilter, media, memberFilter, photoTagFilter, search, selectedType])

  const sortedMedia = useMemo(() => [...filteredMedia].sort((a, b) => {
    if (sortOrder === 'alphabetical') return a.title.localeCompare(b.title)
    if (sortOrder === 'recent') return b.addedAt.localeCompare(a.addedAt)
    const aUnknown = a.datePrecision === 'unknown' || !a.year
    const bUnknown = b.datePrecision === 'unknown' || !b.year
    if (aUnknown !== bUnknown) return aUnknown ? 1 : -1
    if (aUnknown && bUnknown) return 0
    const aYear = a.year!
    const bYear = b.year!
    return sortOrder === 'newest' ? bYear - aYear : aYear - bYear
  }), [filteredMedia, sortOrder])
  const photoQueue = useMemo(() => {
    const allPhotos = media.filter((item) => item.kind === 'photo')
    if (initialPhotoQueueIds.length) {
      const byId = new Map(allPhotos.map((item) => [item.id, item]))
      const associated = initialPhotoQueueIds.flatMap((id) => { const item = byId.get(id); return item ? [item] : [] })
      if (associated.length) return associated
    }
    return sortedMedia.filter((item) => item.kind === 'photo')
  }, [media, sortedMedia, initialPhotoQueueIds])

  useEffect(() => {
    const updateFullscreen = () => setViewerFullscreen(Boolean(document.fullscreenElement && document.fullscreenElement === viewerElementRef.current))
    document.addEventListener('fullscreenchange', updateFullscreen)
    return () => document.removeEventListener('fullscreenchange', updateFullscreen)
  }, [])

  useEffect(() => {
    if (!slideshowPlaying || selectedMedia?.kind !== 'photo' || photoQueue.length < 2) return
    const timer = window.setInterval(() => movePhoto(1), 3500)
    return () => window.clearInterval(timer)
  }, [slideshowPlaying, selectedMedia?.id, photoQueue])

  useEffect(() => { if (selectedMedia?.kind !== 'photo') setSlideshowPlaying(false) }, [selectedMedia?.kind])

  useEffect(() => {
    if (!selectedMedia) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeButtonRef.current?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      if (event.key === 'Escape') { event.preventDefault(); closeViewer(); return }
      if (target instanceof Element && target.closest('audio,video,input,select,textarea')) return
      if (selectedMedia.kind === 'photo' && event.key === 'ArrowLeft') { event.preventDefault(); movePhoto(-1) }
      if (selectedMedia.kind === 'photo' && event.key === 'ArrowRight') { event.preventDefault(); movePhoto(1) }
      if (selectedMedia.kind === 'photo' && (event.key === '+' || event.key === '=')) { event.preventDefault(); setZoom((value) => Math.min(4, +(value + 0.25).toFixed(2))) }
      if (selectedMedia.kind === 'photo' && event.key === '-') { event.preventDefault(); setZoom((value) => Math.max(1, +(value - 0.25).toFixed(2))) }
      if (selectedMedia.kind === 'photo' && event.key === '0') { event.preventDefault(); setZoom(1) }
      if (event.key === 'Tab') {
        const focusable = Array.from(document.querySelectorAll<HTMLElement>('.media-dialog button:not([disabled]), .media-dialog a[href], .media-dialog video, .media-dialog audio'))
        if (!focusable.length) return
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = previousOverflow
    }
  }, [selectedMedia, photoQueue])

  const counts = useMemo(() => ({
    all: media.length,
    photo: media.filter((item) => item.kind === 'photo').length,
    video: media.filter((item) => item.kind === 'video').length,
    audio: media.filter((item) => item.kind === 'audio').length,
  }), [media])

  function clearFilters() {
    setSelectedType('all'); setAlbumFilter('all'); setMemberFilter('all'); setDateFilter('all'); setLocationFilter('all'); setSearch('')
  }

  function assignAlbum(mediaId: string, nextAlbumId: string) {
    if (archive?.canEdit) void archive.onAssignAlbum(mediaId, nextAlbumId).then(() => setMedia((current) => current.map((item) => item.id === mediaId ? { ...item, albumId: nextAlbumId } : item))).catch((error: Error) => setAlbumError(error.message))
    else setMedia((current) => current.map((item) => item.id === mediaId ? { ...item, albumId: nextAlbumId } : item))
  }

  function togglePerson(mediaId: string, person: string) {
    const selected = !(media.find((item) => item.id === mediaId)?.people.includes(person) ?? false)
    const personId = archive?.people.find((entry) => entry.name === person)?.id
    if (archive?.canEdit && personId) void archive.onTogglePerson(mediaId, personId, selected).catch((error: Error) => setEditError(error.message))
    setMedia((current) => current.map((item) => item.id !== mediaId ? item : {
      ...item,
      people: item.people.includes(person) ? item.people.filter((name) => name !== person) : [...item.people, person],
      personIds: selected ? [...(item.personIds ?? []), ...(personId ? [personId] : [])] : (item.personIds ?? []).filter((id) => id !== personId),
    }))
  }

  async function saveArchiveMetadata() {
    if (!archive?.canEdit || !selectedMedia) return
    setSaving(true); setEditError(''); setEditStatus('')
    try {
      const externalVideoUrl = selectedMedia.kind === 'video' ? (editExternalVideoUrl.trim() ? validateExternalVideoUrl(editExternalVideoUrl) : '') : undefined
      if (selectedMedia.kind === 'video' && editExternalVideoUrl.trim() && !externalVideoUrl) throw new Error('Use an HTTPS Google Drive or Dropbox sharing URL.')
      await archive.onUpdate(selectedMedia.id, { title: editTitle.trim(), description: editDescription.trim(), story: editStory.trim(), dateText: editDate.trim(), dateValue: editDateValue, datePrecision: editPrecision, locationId: editLocation, externalVideoUrl: typeof externalVideoUrl === 'string' ? externalVideoUrl : undefined, sensitivity: editSensitivity })
      setMedia((current) => current.map((item) => item.id === selectedMedia.id ? { ...item, title: editTitle.trim(), description: editDescription.trim(), story: editStory.trim(), externalVideoUrl: typeof externalVideoUrl === 'string' && externalVideoUrl ? externalVideoUrl : undefined, sensitivity: editSensitivity as 'general' | 'sensitive' | 'child', dateLabel: editDate.trim() || (editDateValue ? (editPrecision === 'approximate' ? `c. ${editDateValue}` : editDateValue) : 'Date unknown'), dateText: editDate.trim(), dateValue: editDateValue, datePrecision: editPrecision === 'approximate' ? 'approximate' : editPrecision === 'unknown' ? 'unknown' : 'exact', locationId: editLocation, location: archive.locations.find((location) => location.id === editLocation)?.label ?? '' } : item))
      setEditStatus('Archive details saved locally.')
    } catch (error) { setEditError(error instanceof Error ? error.message : 'Archive details could not be saved.') }
    finally { setSaving(false) }
  }

  async function createExternalVideo(event: FormEvent) {
    event.preventDefault()
    if (!archive?.canEdit || !archive.onCreateExternalVideo) return
    const externalVideoUrl = validateExternalVideoUrl(newVideo.externalVideoUrl)
    if (!externalVideoUrl) { setEditError('Use an HTTPS Google Drive or Dropbox sharing URL.'); return }
    if (newVideoPreview && !isAllowedEditedVideoPreview(newVideoPreview)) { setEditError(`Choose an MP4 preview clip no larger than ${Math.round(MAX_PRIVATE_VIDEO_PREVIEW_BYTES / 1024 / 1024)} MB.`); return }
    if (newVideoSource && !newVideoThumbnail) { setEditError('A thumbnail could not be generated from this local video. Try a browser-compatible MP4 or choose a thumbnail from the existing archive.'); return }
    setSaving(true); setEditError('')
    try {
      const item = await archive.onCreateExternalVideo({ ...newVideo, title: newVideo.title.trim(), description: newVideo.description.trim(), externalVideoUrl, previewFile: newVideoPreview, sourceVideoFile: newVideoSource, thumbnailFile: newVideoThumbnail })
      setMedia((current) => [item, ...current]); setShowExternalVideoForm(false)
      setNewVideo({ title: '', description: '', externalVideoUrl: '', dateValue: '', dateText: '', datePrecision: 'unknown', locationId: '', personIds: [], thumbnailMediaId: '', finderTags: '', sensitivity: 'general' })
      setNewVideoPreview(undefined)
      setNewVideoSource(undefined); setNewVideoThumbnail(undefined)
      setEditStatus('External video entry created.')
    } catch (error) { setEditError(error instanceof Error ? error.message : 'External video entry could not be created.') }
    finally { setSaving(false) }
  }

  function addUploadFiles(selected: FileList | File[]) {
    const incoming = [...selected]
    const allowed = incoming.filter((file) => {
      const extension = file.name.split('.').pop()?.toLocaleLowerCase()
      const ok = ((file.type.startsWith('image/') || !file.type) && ['jpg','jpeg','png','webp'].includes(extension ?? ''))
        || (['mp4','mov'].includes(extension ?? '') && (file.type.startsWith('video/') || !file.type))
      if (!ok) setUploadError(`${file.name}: choose JPEG, PNG, WebP, MP4 or MOV files.`)
      else if (extension && ['mp4','mov'].includes(extension) && file.size > 15 * 1024 * 1024) setUploadError(`${file.name}: videos must be 15 MB or smaller.`)
      else if (file.size > 64 * 1024 * 1024) setUploadError(`${file.name}: files must be 64 MB or smaller.`)
      return ok && file.size <= (['mp4','mov'].includes(extension ?? '') ? 15 : 64) * 1024 * 1024
    })
    if (allowed.length) {
      setUploadFiles((current) => [...current, ...allowed.filter((file) => !current.some((existing) => existing.name === file.name && existing.size === file.size && existing.lastModified === file.lastModified))])
      setUploadError('')
    }
  }

  async function uploadMedia(event: FormEvent) {
    event.preventDefault()
    if (!archive?.canEdit || !archive.onUploadMedia || !uploadFiles.length) return
    setUploadBusy(true); setUploadError(''); setUploadProgress('Preparing files…')
    try {
      let albumId = uploadAlbumId
      if (createUploadAlbum) {
        const title = uploadAlbumTitle.trim()
        if (!title) throw new Error('Enter a name for the new album.')
        if (albums.some((album) => album.title.toLocaleLowerCase() === title.toLocaleLowerCase())) throw new Error('An album with that name already exists.')
        const created = await archive.onCreateAlbum(title, '')
        setAlbums((current) => [...current, created]); albumId = created.id
      }
      const result = await archive.onUploadMedia({
        files: uploadFiles, title: uploadTitle.trim(), description: uploadDescription.trim(),
        dateValue: uploadDateValue, dateText: uploadDateText.trim(), datePrecision: uploadDatePrecision,
        locationId: uploadLocationId, personIds: uploadPersonIds, albumId,
        onProgress: (complete, total, filename) => setUploadProgress(`Uploading ${complete} of ${total}: ${filename}`),
      })
      setMedia((current) => [...result.items, ...current])
      setSelectedType('all'); setAlbumFilter('all'); setSearch('')
      setUploadProgress(result.duplicates.length ? `Uploaded ${result.items.length}; skipped ${result.duplicates.length} duplicate file${result.duplicates.length === 1 ? '' : 's'}.` : `Uploaded ${result.items.length} file${result.items.length === 1 ? '' : 's'}.`)
      setEditStatus(result.duplicates.length ? `Upload complete. Duplicate files skipped: ${result.duplicates.join(', ')}.` : `Upload complete. ${result.items.length} item${result.items.length === 1 ? '' : 's'} added to the private archive.`)
      setUploadFiles([]); setUploadTitle(''); setUploadDescription(''); setUploadDateValue(''); setUploadDateText(''); setUploadDatePrecision('unknown'); setUploadLocationId(''); setUploadPersonIds([]); setUploadAlbumId(''); setCreateUploadAlbum(false); setUploadAlbumTitle('')
    } catch (error) { setUploadError(error instanceof Error ? error.message : 'The selected media could not be uploaded.') }
    finally { setUploadBusy(false) }
  }

  async function toggleEvent(mediaId: string, eventId: string, selected: boolean) {
    if (!archive?.canEdit) return
    try {
      await archive.onToggleEvent(mediaId, eventId, selected)
      setMedia((current) => current.map((item) => item.id === mediaId ? { ...item, eventIds: selected ? [...(item.eventIds ?? []), eventId] : (item.eventIds ?? []).filter((id) => id !== eventId) } : item))
    } catch (error) { setEditError(error instanceof Error ? error.message : 'Event association could not be saved.') }
  }

  async function applyBulkPersonTag() {
    if (!archive?.canEdit || !bulkPersonId || !bulkSelected.length) return
    setBulkStatus('Saving person links…')
    const results = await Promise.allSettled(bulkSelected.map(async (mediaId) => {
      const item = media.find((entry) => entry.id === mediaId)
      if (item?.personIds?.includes(bulkPersonId)) return mediaId
      await archive.onTogglePerson(mediaId, bulkPersonId, true)
      return mediaId
    }))
    const savedIds = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
    const person = archive.people.find((entry) => entry.id === bulkPersonId)
    if (person && savedIds.length) setMedia((current) => current.map((item) => savedIds.includes(item.id) ? { ...item, people: item.people.includes(person.name) ? item.people : [...item.people, person.name], personIds: [...new Set([...(item.personIds ?? []), bulkPersonId])] } : item))
    setBulkStatus(results.some((result) => result.status === 'rejected') ? `${savedIds.length} saved; some links need retry.` : `Tagged ${savedIds.length} photographs.`)
    setBulkSelected([]); setBulkPersonId('')
  }

  async function synchronizeArchive() {
    if (!archive || syncBusy) return
    setSyncBusy(true); setSyncSummary(''); setSyncError('')
    try {
      const result = initialType === 'video' && archive.onSyncVideos ? await archive.onSyncVideos() : await archive.onSync()
      setSyncSummary(formatArchiveSyncSummary(result))
    } catch (cause) { setSyncError(cause instanceof Error ? cause.message : 'Local archive synchronization failed.') }
    finally { setSyncBusy(false) }
  }

  async function resolveReview(review: ArchiveMediaData['reviews'][number], type: 'person'|'event'|'location') {
    if (!archive?.canEdit) return
    const [selectedType, targetId] = (tagTargets[review.id] ?? '').split(':')
    if (!targetId || selectedType !== type) { setEditError('Choose a record to link this Finder tag to.'); return }
    try {
      await archive.onResolveTag(review.id, type, targetId)
      setReviewRows((current) => current.map((row) => row.id === review.id ? { ...row, status: 'resolved' } : row))
      if (type === 'person') {
        const person = archive.people.find((entry) => entry.id === targetId)
        if (person) setMedia((current) => current.map((item) => item.id === review.mediaId ? { ...item, people: item.people.includes(person.name) ? item.people : [...item.people, person.name], personIds: [...(item.personIds ?? []), targetId] } : item))
      }
      if (type === 'event') setMedia((current) => current.map((item) => item.id === review.mediaId ? { ...item, eventIds: [...(item.eventIds ?? []), targetId] } : item))
      if (type === 'location') {
        const location = archive.locations.find((entry) => entry.id === targetId)
        setMedia((current) => current.map((item) => item.id === review.mediaId ? { ...item, location: location?.label ?? '', locationId: targetId } : item))
      }
    } catch (error) { setEditError(error instanceof Error ? error.message : 'Finder tag could not be resolved.') }
  }

  async function createAlbum(event: FormEvent) {
    event.preventDefault(); setAlbumError('')
    const title = albumTitle.trim()
    if (!title) { setAlbumError('Enter an album name.'); return }
    if (albums.some((album) => album.title.toLowerCase() === title.toLowerCase())) { setAlbumError('An album with that name already exists.'); return }
    if (archive?.canEdit) {
      try { const album = await archive.onCreateAlbum(title, albumDescription.trim()); setAlbums((current) => [...current, album]); setAlbumTitle(''); setAlbumDescription(''); setShowAlbumForm(false); setAlbumFilter('all'); return }
      catch (error) { setAlbumError(error instanceof Error ? error.message : 'Album could not be created.'); return }
    }
    const album = { id: `album-${Date.now()}`, title, description: albumDescription.trim() || 'A new synthetic demonstration album.' }
    setAlbums((current) => [...current, album]); setAlbumTitle(''); setAlbumDescription(''); setShowAlbumForm(false); setAlbumFilter('all')
  }

  if (loadState === 'loading') return <main className="media-library-page" aria-busy="true"><section className="media-library-wrap"><div className="media-loading-head"><span className="media-shimmer" /><span className="media-shimmer" /></div><div className="media-skeleton-grid">{Array.from({ length: 6 }, (_, index) => <div className="media-skeleton" key={index}><span /><i /><i /></div>)}</div><p className="media-loading-label">Loading the media library…</p></section></main>
  if (loadState === 'error') return <main className="media-library-page"><section className="media-library-wrap"><div className="media-error-state" role="alert"><span aria-hidden="true">!</span><p className="eyebrow">Media library unavailable</p><h1>We couldn't open these memories.</h1><p>{errorMessage}</p>{onRetry && <button type="button" className="media-primary" onClick={onRetry}>Try again <span>↗</span></button>}</div></section></main>

  return <main className="media-library-page">
    <div className="media-library-wrap">
      <header className="media-page-heading">
        <div><p className="eyebrow"><span className="eyebrow-mark">✳</span> {archive ? 'Private family collection' : 'A family media library'}</p><h1>Photographs, films<br /><em>& recordings.</em></h1><p className="media-heading-copy">{archive ? 'Original archive media stored in private family Storage.' : 'Browse a small, fictional collection of places, moments and sounds. Every person and record here is synthetic.'}</p></div>
        <div className="media-heading-aside"><span className="media-heading-icon">▧</span><strong>{counts.all}</strong><small>{archive ? 'private items' : 'sample items'}</small><span className="media-synthetic-stamp">{archive ? 'PRIVATE ARCHIVE' : 'SYNTHETIC EXAMPLES'}</span>{archive?.canEdit && archive.onUploadMedia && <button type="button" className="media-primary" onClick={() => { setShowUploadForm((open) => !open); setUploadError('') }}>{showUploadForm ? 'Cancel upload' : '＋ Upload Media'}</button>}{archive?.canEdit && <button type="button" className="media-secondary" onClick={() => { setShowExternalVideoForm((open) => !open); setEditError('') }}>{showExternalVideoForm ? 'Cancel' : '＋ Add external video'}</button>}{archive?.canEdit && localArchiveSyncEnabled() && <button type="button" className="media-secondary archive-sync-action" onClick={() => void synchronizeArchive()} disabled={syncBusy}>{syncBusy ? 'Syncing…' : initialType === 'video' ? 'Sync short videos' : 'Sync Family Archive'}</button>}</div>
      </header>
      {(syncSummary || syncError) && <p className={syncError ? 'media-inline-error' : 'media-sync-summary'} role={syncError ? 'alert' : 'status'}>{syncError || syncSummary}</p>}
      {syncBusy && <p className="archive-sync-progress" role="status"><span aria-hidden="true" />Scanning the archive and subfolders, checking duplicates, reading Finder tags, and preparing private thumbnails…</p>}
      {showUploadForm && archive?.canEdit && archive.onUploadMedia && <form className="media-album-form media-direct-upload" aria-label="Upload media form" onSubmit={(event) => void uploadMedia(event)}>
        <p className="eyebrow">Administrator upload · private archive</p><h2>Upload photographs and videos</h2><p>Original files stay at full quality in private family Storage. A smaller preview is created for the gallery.</p>
        <label className="media-upload-drop" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); addUploadFiles(event.dataTransfer.files) }}><span>Drop files here or choose from your device</span><input type="file" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,.jpg,.jpeg,.png,.webp,.mp4,.mov" aria-label="Choose photographs or video files" onChange={(event) => { if (event.target.files) addUploadFiles(event.target.files); event.target.value = '' }} /><small>JPEG, PNG or WebP photographs up to 64 MB; MP4 or MOV video up to 15 MB.</small></label>
        {uploadFiles.length > 0 && <div className="media-upload-previews" aria-label="Selected media previews">{uploadFiles.map((file, index) => <article key={`${file.name}:${file.size}:${file.lastModified}`}><div>{file.type.startsWith('image/') ? <img src={uploadPreviews[index]} alt={`Preview of ${file.name}`} /> : <video src={uploadPreviews[index]} muted playsInline preload="metadata" aria-label={`Preview of ${file.name}`} />}</div><strong title={file.name}>{file.name}</strong><small>{(file.size / 1024 / 1024).toFixed(1)} MB</small><button type="button" aria-label={`Remove ${file.name}`} onClick={() => setUploadFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))}>Remove</button></article>)}</div>}
        <label>Title <span className="media-optional">Optional · defaults to each filename</span><input maxLength={180} value={uploadTitle} onChange={(event) => setUploadTitle(event.target.value)} /></label>
        <label>Description<textarea rows={3} maxLength={5000} value={uploadDescription} onChange={(event) => setUploadDescription(event.target.value)} /></label>
        <div className="media-form-row"><label>Date taken<input type="date" value={uploadDateValue} onChange={(event) => setUploadDateValue(event.target.value)} /></label><label>Date precision<select value={uploadDatePrecision} onChange={(event) => setUploadDatePrecision(event.target.value)}><option value="unknown">Unknown</option><option value="exact">Exact</option><option value="approximate">Approximate</option></select></label></div>
        <label>Date note <span className="media-optional">Optional · e.g. around 1960 or summer 1974</span><input maxLength={160} value={uploadDateText} onChange={(event) => setUploadDateText(event.target.value)} /></label>
        <label>Location<select value={uploadLocationId} onChange={(event) => setUploadLocationId(event.target.value)}><option value="">Location unknown</option>{archive?.locations.map((location) => <option key={location.id} value={location.id}>{location.label}</option>)}</select></label>
        <div className="media-upload-members"><label>Find family members<input type="search" value={uploadMemberSearch} onChange={(event) => setUploadMemberSearch(event.target.value)} placeholder="Search names" /></label><fieldset><legend>Associate family members</legend>{archive?.people.filter((person) => `${person.name} ${person.searchNames.join(' ')}`.toLocaleLowerCase().includes(uploadMemberSearch.toLocaleLowerCase())).map((person) => <label key={person.id}><input type="checkbox" checked={uploadPersonIds.includes(person.id)} onChange={(event) => setUploadPersonIds((current) => event.target.checked ? [...new Set([...current, person.id])] : current.filter((id) => id !== person.id))} />{person.name}{person.birthYear ? ` · ${person.birthYear}` : ''}</label>)}</fieldset><small>{uploadPersonIds.length} selected</small></div>
        <label>Album<select value={createUploadAlbum ? '__new__' : uploadAlbumId} onChange={(event) => { if (event.target.value === '__new__') { setCreateUploadAlbum(true); setUploadAlbumId('') } else { setCreateUploadAlbum(false); setUploadAlbumId(event.target.value) } }}><option value="">Unsorted</option>{albums.map((album) => <option key={album.id} value={album.id}>{album.title}</option>)}<option value="__new__">＋ Create a new album</option></select></label>
        {createUploadAlbum && <label>New album name<input required maxLength={60} value={uploadAlbumTitle} onChange={(event) => setUploadAlbumTitle(event.target.value)} /></label>}
        {uploadProgress && <p className="media-upload-progress" role="status">{uploadProgress}</p>}{uploadError && <p className="media-inline-error" role="alert">{uploadError}</p>}
        <div className="media-upload-actions"><button type="button" className="media-secondary" onClick={() => { setShowUploadForm(false); setUploadFiles([]); setUploadError(''); setUploadProgress('') }} disabled={uploadBusy}>Cancel</button><button type="submit" className="media-primary" disabled={uploadBusy || !uploadFiles.length}>{uploadBusy ? 'Uploading…' : `Upload ${uploadFiles.length || ''} media file${uploadFiles.length === 1 ? '' : 's'}`}</button></div>
      </form>}
      {showExternalVideoForm && archive?.canEdit && <form className="media-album-form hybrid-video-form" aria-label="Add external video form" onSubmit={(event) => void createExternalVideo(event)}>
        <p className="eyebrow">Google Drive home movie</p><h2>Add a video entry</h2><p>The original stays on your Mac and in Drive. Selecting it here generates and uploads only a still thumbnail to private Supabase Storage.</p>
        <label>Title<input required maxLength={180} value={newVideo.title} onChange={(event) => setNewVideo((value) => ({ ...value, title: event.target.value }))} /></label>
        <label>Description<textarea rows={2} value={newVideo.description} onChange={(event) => setNewVideo((value) => ({ ...value, description: event.target.value }))} /></label>
        <label>Google Drive file sharing URL<input type="url" required placeholder="https://drive.google.com/file/d/…/view?usp=sharing" value={newVideo.externalVideoUrl} onChange={(event) => setNewVideo((value) => ({ ...value, externalVideoUrl: event.target.value }))} /><small>Use the individual file’s Share → Copy link URL. The link is saved only in the private Supabase database.</small></label>
        <label>Website access<select value={newVideo.sensitivity} onChange={(event) => setNewVideo((value) => ({ ...value, sensitivity: event.target.value }))}><option value="sensitive">Administrators only</option><option value="general">Active family members</option></select><small>Active family members and read-only accounts can access records marked Active family members.</small></label>
        <label>Short edited preview <span className="media-optional">Optional · MP4, maximum 15 MB</span><input type="file" accept="video/mp4,.mp4" onChange={(event) => setNewVideoPreview(event.target.files?.[0])} /><small>Choose only a trimmed preview clip. Full-length recordings are not uploaded here.</small></label>
        <label>Original local video<input type="file" accept="video/*,.mov,.mp4" onChange={(event) => { const file = event.target.files?.[0]; setNewVideoSource(file); setNewVideoThumbnail(undefined); if (file) void makeLocalVideoThumbnail(file).then(setNewVideoThumbnail).catch(() => setEditError('This video could not be decoded for thumbnail generation in this browser.')) }} /><small>The video file is read locally to create a still frame. Only the generated thumbnail is uploaded; the original is not.</small></label>
        <div className="media-form-row"><label>Recording date<input type="date" value={newVideo.dateValue} onChange={(event) => setNewVideo((value) => ({ ...value, dateValue: event.target.value }))} /></label><label>Date precision<select value={newVideo.datePrecision} onChange={(event) => setNewVideo((value) => ({ ...value, datePrecision: event.target.value }))}><option value="unknown">Unknown</option><option value="exact">Exact</option><option value="approximate">Approximate</option></select></label></div>
        <label>Date description<input value={newVideo.dateText} onChange={(event) => setNewVideo((value) => ({ ...value, dateText: event.target.value }))} placeholder="Approximate date or descriptive range" /></label>
        <label>Finder tags <span className="media-optional">Optional · one per line</span><textarea rows={2} value={newVideo.finderTags} onChange={(event) => setNewVideo((value) => ({ ...value, finderTags: event.target.value }))} placeholder="Copy the tags from Finder" /></label>
        <label>Location<select value={newVideo.locationId} onChange={(event) => setNewVideo((value) => ({ ...value, locationId: event.target.value }))}><option value="">Location unknown</option>{archive.locations.map((location) => <option key={location.id} value={location.id}>{location.label}</option>)}</select></label>
        <label>Thumbnail from existing media <span className="media-optional">Optional</span><select value={newVideo.thumbnailMediaId} onChange={(event) => setNewVideo((value) => ({ ...value, thumbnailMediaId: event.target.value }))}><option value="">No thumbnail</option>{media.filter((item) => item.thumbnail && item.kind !== 'audio').map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
        <fieldset><legend>Associated family members</legend>{archive.people.map((person) => <label key={person.id}><input type="checkbox" checked={newVideo.personIds.includes(person.id)} onChange={(event) => setNewVideo((value) => ({ ...value, personIds: event.target.checked ? [...value.personIds, person.id] : value.personIds.filter((id) => id !== person.id) }))} />{person.name}</label>)}</fieldset>
        {editError && <p role="alert" className="media-inline-error">{editError}</p>}<button className="media-primary" disabled={saving}>{saving ? 'Saving…' : 'Create video entry'}</button>
      </form>}

      <section className="media-album-shelf" aria-labelledby="album-shelf-title">
        <div className="media-shelf-heading"><div><p className="eyebrow">Gathered by theme</p><h2 id="album-shelf-title">Albums</h2></div>{(!archive || archive.canEdit) && <button type="button" className="media-secondary" onClick={() => { setShowAlbumForm((open) => !open); setAlbumError('') }}>{showAlbumForm ? 'Cancel' : '＋ Create album'}</button>}</div>
        {showAlbumForm && <form className="media-album-form" onSubmit={createAlbum} aria-label="Create album form">
          <label>Album name<input value={albumTitle} onChange={(event) => setAlbumTitle(event.target.value)} maxLength={60} required placeholder="e.g. Seaside days" /></label>
          <label>Description <span className="media-optional">Optional</span><input value={albumDescription} onChange={(event) => setAlbumDescription(event.target.value)} maxLength={150} placeholder="A short note about this album" /></label>
          {albumError && <p role="alert" className="media-inline-error">{albumError}</p>}
          <button className="media-primary" type="submit">Create album <span>↗</span></button>
        </form>}
        <div className="media-album-row">
          {albums.map((album) => {
            const cover = media.find((item) => item.albumId === album.id)
            const count = media.filter((item) => item.albumId === album.id).length
            return <button type="button" className={`media-album-card ${albumFilter === album.id ? 'selected' : ''}`} key={album.id} onClick={() => setAlbumFilter(albumFilter === album.id ? 'all' : album.id)} aria-pressed={albumFilter === album.id}>
              <span className="media-album-cover" style={cover ? { backgroundImage: `linear-gradient(0deg,#102539b8,transparent 75%),url("${cover.thumbnail ?? cover.image}")` } : undefined}><i>{count.toString().padStart(2, '0')}</i></span><span className="media-album-copy"><strong>{album.title}</strong><small>{album.description}</small></span>
            </button>
          })}
          <button type="button" className={`media-album-card media-unfiled-card ${albumFilter === 'unsorted' ? 'selected' : ''}`} onClick={() => setAlbumFilter(albumFilter === 'unsorted' ? 'all' : 'unsorted')} aria-pressed={albumFilter === 'unsorted'}><span className="media-album-cover"><i>{media.filter((item) => !item.albumId).length.toString().padStart(2, '0')}</i><b>＋</b></span><span className="media-album-copy"><strong>Unsorted</strong><small>Items waiting for an album</small></span></button>
        </div>
      </section>

      <section className="media-collection" aria-labelledby="media-collection-title">
        <div className="media-collection-heading"><div><p className="eyebrow">The collection</p><h2 id="media-collection-title">Browse all media</h2></div><div className="media-view-switch" role="group" aria-label="Media view">
          <button type="button" onClick={() => setView('grid')} aria-pressed={view === 'grid'} aria-label="Grid view">▦ <span>Grid</span></button><button type="button" onClick={() => setView('list')} aria-pressed={view === 'list'} aria-label="List view">☷ <span>List</span></button>
        </div></div>

        <div className="media-type-tabs" role="group" aria-label="Filter by media type">
          {(['all', 'photo', 'video', 'audio'] as const).map((type) => <button type="button" key={type} onClick={() => setSelectedType(type)} className={selectedType === type ? 'active' : ''} aria-pressed={selectedType === type}><span aria-hidden="true">{type === 'all' ? '✳' : kindIcon[type]}</span>{type === 'all' ? 'All media' : type === 'photo' ? 'Photographs' : type === 'video' ? 'Films & video' : 'Audio'}<small>{counts[type]}</small></button>)}
        </div>

        <div className="media-filters">
          <label className="media-search"><span aria-hidden="true">⌕</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search titles, people or places" aria-label="Search media" /></label>
          <label>Family member<select aria-label="Filter by family member" value={memberFilter} onChange={(event) => setMemberFilter(event.target.value)}><option value="all">All people</option>{(archive?.people.map((person) => person.name) ?? demoMediaPeople).map((person) => <option key={person}>{person}</option>)}</select></label>
          <label>Album<select aria-label="Filter by album" value={albumFilter} onChange={(event) => setAlbumFilter(event.target.value)}><option value="all">All albums</option>{albums.map((album) => <option key={album.id} value={album.id}>{album.title}</option>)}<option value="unsorted">Unsorted</option></select></label>
          <label>Date<select aria-label="Filter by date" value={dateFilter} onChange={(event) => setDateFilter(event.target.value)}><option value="all">Any date</option><option value="approximate">Approximate dates</option><option value="unknown">Date unknown</option>{decadeOptions.map((decade) => <option key={decade} value={`decade:${decade}`}>{decade}s</option>)}</select></label>
          <label>Location<select aria-label="Filter by location" value={locationFilter} onChange={(event) => setLocationFilter(event.target.value)}><option value="all">All locations</option>{(archive?.locations.map((location) => location.label) ?? locationOptions).map((location) => <option key={location}>{location}</option>)}</select></label>
          <label>Sort by<select aria-label="Sort media" value={sortOrder} onChange={(event) => setSortOrder(event.target.value as MediaSort)}><option value="newest">Newest</option><option value="oldest">Oldest</option><option value="recent">Recently added</option><option value="alphabetical">Alphabetical</option></select></label>
          {archive && selectedType === 'photo' && <label>Photograph tags<select aria-label="Filter photographs by tag status" value={photoTagFilter} onChange={(event) => setPhotoTagFilter(event.target.value as typeof photoTagFilter)}><option value="all">All tag states</option><option value="tagged">Tagged</option><option value="partial">Partially tagged / unidentified</option><option value="untagged">Untagged</option></select></label>}
        </div>

        <div className="media-results-label" aria-live="polite"><span>{sortedMedia.length} {sortedMedia.length === 1 ? 'item' : 'items'}</span><span className="media-results-note">{archive ? 'Private, local archive' : 'Fictional demonstration media only'}</span></div>
        {archive?.canEdit && selectedType === 'photo' && <div className="media-bulk-tag"><label><input type="checkbox" checked={sortedMedia.filter((item) => item.kind === 'photo').length > 0 && sortedMedia.filter((item) => item.kind === 'photo').every((item) => bulkSelected.includes(item.id))} onChange={(event) => setBulkSelected(event.target.checked ? sortedMedia.filter((item) => item.kind === 'photo').map((item) => item.id) : [])} /> Select all visible photos</label><span>{bulkSelected.length} selected</span><select aria-label="Choose family member for bulk tagging" value={bulkPersonId} onChange={(event) => setBulkPersonId(event.target.value)}><option value="">Choose family member</option>{archive.people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select><button disabled={!bulkPersonId || !bulkSelected.length} onClick={() => void applyBulkPersonTag()}>Tag selected photographs</button>{bulkStatus && <span role="status">{bulkStatus}</span>}</div>}
        {media.length === 0 ? <div className="media-empty-state"><span>▧</span><h3>Your media collection is ready.</h3><p>Approved photographs, films and recordings will appear here when the archive is connected.</p></div>
          : sortedMedia.length === 0 ? <div className="media-empty-state"><span>⌕</span><h3>No items match these filters.</h3><p>Try a different name, date, place or album.</p><button className="media-secondary" onClick={clearFilters} type="button">Clear filters</button></div>
            : <div className={`media-items ${view === 'list' ? 'is-list' : 'is-grid'}`}>
              {sortedMedia.map((item) => <article className={`media-card media-card-${item.kind}`} key={item.id} data-media-id={item.id}>
                {archive?.canEdit && item.kind === 'photo' && <label className="media-bulk-select"><input type="checkbox" aria-label={`Select ${item.title} for bulk tagging`} checked={bulkSelected.includes(item.id)} onChange={(event) => setBulkSelected((current) => event.target.checked ? [...new Set([...current, item.id])] : current.filter((id) => id !== item.id))} />Select</label>}
                <button className="media-card-image" data-media-open-id={item.id} type="button" onClick={() => openMedia(item.id)} aria-label={`Open ${kindLabel[item.kind].toLowerCase()}: ${item.title}`}>
                  {item.kind === 'audio' ? <span className="media-card-audio-art" aria-hidden="true"><i>♫</i><small>Audio recording</small></span> : archive && !item.thumbnail ? <span className="media-card-preview-placeholder" aria-hidden="true">{item.kind === 'video' ? '▷' : '▧'}</span> : <img src={item.thumbnail ?? item.image} alt={item.alt} loading="lazy" decoding="async" onError={() => void refreshPreview(item.id)} />}
                  <span className={`media-kind-badge kind-${item.kind}`}><i aria-hidden="true">{kindIcon[item.kind]}</i>{kindLabel[item.kind]}</span>
                  {item.kind === 'video' && <span className="media-duration">{item.duration}</span>}
                  {item.kind === 'audio' && <span className="media-audio-mark" aria-hidden="true">♫</span>}
                  {item.kind === 'video' && <span className="media-play-mark" aria-hidden="true">▶</span>}
                </button>
                <div className="media-card-body"><div className="media-card-title-row"><button className="media-card-title" data-media-open-id={item.id} type="button" onClick={() => openMedia(item.id)}>{item.title}</button><span className="media-date-pill">{item.dateLabel}</span></div>
                  <p className="media-card-description">{item.description}</p>
                  <div className="media-meta-line"><span>⌖ {item.location || 'Location unknown'}</span><span>{item.people.length ? archive ? <>◉ {item.people.map((person, index) => { const id = item.personIds?.[index] ?? archive.people.find((entry) => entry.name === person)?.id; return <span key={`${item.id}-${id ?? person}`}>{index > 0 && ', '}{id ? <button className="media-person-link" type="button" onClick={() => archive.onPersonClick(id)}>{person}</button> : person}</span> })}</> : `◉ ${item.people.join(', ')}` : '◉ No person tagged'}{item.unidentified ? <i className="media-unidentified-badge"> · unidentified person</i> : null}</span></div>
                  {item.kind === 'photo' && (!archive || archive.canEdit) && <div className="media-tag-control"><button type="button" className="media-tag-toggle" aria-expanded={expandedTagMediaId === item.id} onClick={() => { setExpandedTagMediaId((current) => current === item.id ? null : item.id); setTagSearch('') }}>Tag family members <span>({item.people.length})</span></button>{expandedTagMediaId === item.id && <div>{archive && <input type="search" value={tagSearch} onChange={(event) => setTagSearch(event.target.value)} placeholder="Search current, maiden or other names" aria-label="Search names to tag" />}{archive ? archive.people.filter((person) => `${person.name} ${person.searchNames.join(' ')}`.toLocaleLowerCase().includes(tagSearch.trim().toLocaleLowerCase())).map((person) => <label key={person.id}><input type="checkbox" checked={(item.personIds ?? []).includes(person.id)} onChange={() => togglePerson(item.id, person.name)} />{person.name}{person.searchNames.length > 0 && <small> · also known by {person.searchNames.join(', ')}</small>}</label>) : demoMediaPeople.map((person) => <label key={person}><input type="checkbox" checked={item.people.includes(person)} onChange={() => togglePerson(item.id, person)} />{person}</label>)}</div>}</div>}
                  {archive?.canEdit && item.kind !== 'photo' && <div className="media-tag-control"><button type="button" className="media-tag-toggle" aria-expanded={expandedTagMediaId === item.id} onClick={() => { setExpandedTagMediaId((current) => current === item.id ? null : item.id); setTagSearch('') }}>Tag family members <span>({item.people.length})</span></button>{expandedTagMediaId === item.id && <div><input type="search" value={tagSearch} onChange={(event) => setTagSearch(event.target.value)} placeholder="Search current, maiden or other names" aria-label="Search names to tag" />{archive.people.filter((person) => `${person.name} ${person.searchNames.join(' ')}`.toLocaleLowerCase().includes(tagSearch.trim().toLocaleLowerCase())).map((person) => <label key={person.id}><input type="checkbox" checked={(item.personIds ?? []).includes(person.id)} onChange={() => togglePerson(item.id, person.name)} />{person.name}{person.searchNames.length > 0 && <small> · also known by {person.searchNames.join(', ')}</small>}</label>)}</div>}</div>}
                  {(!archive || archive.canEdit) && <label className="media-album-assignment">Album<select aria-label={`Album for ${item.title}`} value={item.albumId} onChange={(event) => assignAlbum(item.id, event.target.value)}><option value="">Unsorted</option>{albums.map((album) => <option value={album.id} key={album.id}>{album.title}</option>)}</select></label>}
                </div>
              </article>)}
            </div>}
      </section>
      {archive?.canEdit && reviewRows.length > 0 && (() => {
        const groups = new Map<string, typeof reviewRows>()
        for (const row of reviewRows) groups.set(row.mediaId, [...(groups.get(row.mediaId) ?? []), row])
        const allGroups = [...groups.entries()].map(([mediaId, rows]) => ({ mediaId, rows, item: media.find((entry) => entry.id === mediaId) }))
          .filter((group) => group.item?.kind === 'photo')
        const awaiting = allGroups.filter((group) => group.rows.some((row) => row.status === 'needs_review'))
        const remainingTags = reviewRows.filter((row) => row.status === 'needs_review').length
        const filtered = allGroups.filter((group) => {
          const pending = group.rows.some((row) => row.status === 'needs_review')
          const done = group.rows.every((row) => row.status !== 'needs_review')
          const partial = pending && group.rows.some((row) => row.status === 'resolved')
          return reviewFilter === 'unresolved' ? pending && !partial : reviewFilter === 'partial' ? partial : done
        })
        return <section className="media-tag-review" aria-labelledby="tag-review-title">
          <div className="tag-review-heading"><div><p className="eyebrow">Finder tags · administrator review</p><h2 id="tag-review-title">Photo Albums — Tag Review</h2><p>Each photograph appears once. Confirm suggested identities manually; unresolved tags stay in the review queue.</p></div><div className="tag-review-counts"><strong>{awaiting.length}</strong><span>photographs awaiting review</span><strong>{remainingTags}</strong><span>unresolved tags remaining</span></div></div>
          <div className="tag-review-filters" role="group" aria-label="Filter photographs by tag review status">
            {([['unresolved','Unresolved'],['partial','Partially matched'],['completed','Completed']] as const).map(([value,label]) => <button key={value} type="button" aria-pressed={reviewFilter === value} onClick={() => setReviewFilter(value)}>{label}<span>{value === 'unresolved' ? awaiting.filter((group) => !group.rows.some((row) => row.status === 'resolved')).length : value === 'partial' ? allGroups.filter((group) => group.rows.some((row) => row.status === 'needs_review') && group.rows.some((row) => row.status === 'resolved')).length : allGroups.filter((group) => group.rows.every((row) => row.status !== 'needs_review')).length}</span></button>)}
          </div>
          <div className="tag-review-list">{filtered.slice(0, reviewLimit).map(({ mediaId, rows, item }) => {
            if (!item) return null
            const pendingRows = rows.filter((row) => row.status === 'needs_review')
            const assignedNames = item.people.length ? item.people.join(', ') : 'No family members linked yet'
            return <article className="tag-review-photo" key={mediaId}>
              <button className="tag-review-photo-thumb" type="button" onClick={() => openMedia(mediaId)} aria-label={`Enlarge ${item.originalFilename || item.title}`}>
                {item.thumbnail || item.image ? <img src={item.thumbnail || item.image} alt="" loading="lazy" decoding="async" onError={() => void refreshPreview(mediaId)} /> : <span>Photograph</span>}
              </button>
              <div className="tag-review-photo-main">
                <header><div><h3>{item.originalFilename || item.title}</h3><p>{item.title}</p></div><span className={`tag-review-status ${pendingRows.length ? rows.some((row) => row.status === 'resolved') ? 'partial' : 'pending' : 'done'}`}>{pendingRows.length ? rows.some((row) => row.status === 'resolved') ? 'Partially matched' : 'Unresolved' : 'Completed'}</span></header>
                <dl><div><dt>Existing Finder tags</dt><dd>{rows.map((row) => row.tag).join(' · ') || 'None recorded'}</dd></div><div><dt>Linked family members</dt><dd>{assignedNames}</dd></div></dl>
                <div className="tag-review-tag-list">{rows.map((review) => {
                  const suggested = archive.people.filter((person) => review.candidateIds.includes(person.id))
                  const query = tagSearch.trim().toLocaleLowerCase()
                  const options = archive.people.filter((person) => `${person.name} ${person.searchNames.join(' ')}`.toLocaleLowerCase().includes(query))
                  return <section className="tag-review-tag" key={review.id}>
                    <div className="tag-review-tag-copy"><strong>{review.tag}</strong><span>{review.status === 'resolved' ? 'Manually confirmed' : review.status === 'ignored' ? 'Removed from review' : suggested.length ? `Suggested matches: ${suggested.map((person) => person.name + (person.birthYear ? ` (${person.birthYear})` : '')).join(', ')}` : 'No suggested match'}</span></div>
                    {review.status === 'needs_review' && <div className="tag-review-actions">
                      <label className="tag-review-search">Search family members<input type="search" value={tagSearch} onChange={(event) => setTagSearch(event.target.value)} placeholder="Search names or alternate names" /></label>
                      <label className="tag-review-select">Family member<select aria-label={`Family member for ${review.tag}`} value={tagTargets[review.id] ?? ''} onChange={(event) => setTagTargets((current) => ({ ...current, [review.id]: event.target.value ? `person:${event.target.value}` : '' }))}><option value="">Choose a person…</option>{suggested.length > 0 && <optgroup label="Suggested matches (manual confirmation required)">{suggested.filter((person) => !query || `${person.name} ${person.searchNames.join(' ')}`.toLocaleLowerCase().includes(query)).map((person) => <option key={`s-${person.id}`} value={person.id}>{person.name}{person.birthYear ? ` · b. ${person.birthYear}` : ''}</option>)}</optgroup>}<optgroup label="All family members">{options.filter((person) => !suggested.some((match) => match.id === person.id)).map((person) => <option key={person.id} value={person.id}>{person.name}{person.birthYear ? ` · b. ${person.birthYear}` : ''}{person.searchNames.length ? ` · ${person.searchNames.join(', ')}` : ''}</option>)}</optgroup></select></label>
                      <button type="button" className="tag-review-assign" disabled={!tagTargets[review.id]} onClick={() => void resolveReview(review, 'person')}>Assign Person</button>
                      <button type="button" className="tag-review-add-person" onClick={() => { setExpandedTagMediaId(mediaId); setTagSearch(''); document.querySelector(`[data-tag-person-tools="${mediaId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }) }}>Add Another Person</button>
                      <button type="button" className="tag-review-remove" onClick={() => void archive.onIgnoreTag(review.id).then(() => setReviewRows((current) => current.map((row) => row.id === review.id ? { ...row, status: 'ignored' } : row))).catch((error: Error) => setEditError(error.message))}>Remove Tag</button>
                      <button type="button" className="tag-review-leave" onClick={() => setTagTargets((current) => ({ ...current, [review.id]: '' }))}>Leave Unresolved</button>
                    </div>}
                  </section>
                })}</div>
                <div className="tag-review-person-tools" data-tag-person-tools={mediaId}><button type="button" className="media-tag-toggle" aria-expanded={expandedTagMediaId === mediaId} onClick={() => { setExpandedTagMediaId((current) => current === mediaId ? null : mediaId); setTagSearch('') }}>Add another person to this photograph <span>({item.people.length} linked)</span></button>{expandedTagMediaId === mediaId && <div className="tag-review-person-picker"><label>Search family members<input type="search" value={tagSearch} onChange={(event) => setTagSearch(event.target.value)} placeholder="Search names" /></label>{archive.people.filter((person) => `${person.name} ${person.searchNames.join(' ')}`.toLocaleLowerCase().includes(tagSearch.trim().toLocaleLowerCase())).map((person) => <label className="tag-review-person-option" key={person.id}><input type="checkbox" checked={(item.personIds ?? []).includes(person.id)} onChange={() => { const selected = !(item.personIds ?? []).includes(person.id); void archive.onTogglePerson(mediaId, person.id, selected).then(() => setMedia((current) => current.map((entry) => entry.id !== mediaId ? entry : { ...entry, personIds: selected ? [...new Set([...(entry.personIds ?? []), person.id])] : (entry.personIds ?? []).filter((id) => id !== person.id), people: selected ? [...new Set([...entry.people, person.name])] : entry.people.filter((name) => name !== person.name) }))).catch((error: Error) => setEditError(error.message)) }} />{person.name}{person.birthYear ? ` · b. ${person.birthYear}` : ''}</label>)}</div>}</div>
              </div>
            </article>
          })}{filtered.length === 0 && <p className="tag-review-empty">No photographs in this status.</p>}</div>
          {filtered.length > reviewLimit && <button type="button" className="media-tag-review-toggle" onClick={() => setReviewLimit((current) => current + 40)}>Load more photographs ({filtered.length - reviewLimit} remaining)</button>}
        </section>
      })()}
      <p className="media-privacy-note"><span aria-hidden="true">◇</span> {archive ? 'Short edited preview clips and thumbnails use private Supabase Storage. Full-length recordings stay with their approved external provider; archive originals are preserved.' : 'Synthetic preview only. The original family archive has not been accessed; this screen does not upload or save media.'}</p>
    </div>

    {selectedMedia && <div className="media-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeViewer() }}>
      <section ref={viewerElementRef} className={`media-dialog media-viewer-${selectedMedia.kind}`} role="dialog" aria-modal="true" aria-labelledby="media-dialog-title" aria-describedby="media-dialog-description">
        <button ref={closeButtonRef} type="button" className="media-dialog-close" onClick={closeViewer} aria-label="Close media viewer">×</button>
        <div className="media-dialog-art">
          {selectedMedia.kind === 'photo' && <>
          <div className="media-viewer-toolbar" role="group" aria-label="Photograph viewer controls">
              <button type="button" onClick={() => movePhoto(-1)} aria-label="Previous photograph" disabled={photoQueue.length < 2}>‹</button>
              <span>{Math.max(0, photoQueue.findIndex((item) => item.id === selectedMedia.id) + 1)} / {photoQueue.length}</span>
              <button type="button" onClick={() => movePhoto(1)} aria-label="Next photograph" disabled={photoQueue.length < 2}>›</button>
              <span className="media-viewer-toolbar-spacer" />
              <button type="button" onClick={() => setZoom((value) => Math.max(1, +(value - 0.25).toFixed(2)))} aria-label="Zoom out" disabled={zoom <= 1}>−</button>
              <span>{Math.round(zoom * 100)}%</span>
              <button type="button" onClick={() => setZoom((value) => Math.min(4, +(value + 0.25).toFixed(2)))} aria-label="Zoom in" disabled={zoom >= 4}>＋</button>
              <button type="button" onClick={() => setZoom(1)} aria-label="Reset photograph zoom" disabled={zoom === 1}>Reset</button>
              <button type="button" onClick={() => setSlideshowPlaying((value) => !value)} aria-label={slideshowPlaying ? 'Pause slideshow' : 'Start slideshow'} disabled={photoQueue.length < 2}>{slideshowPlaying ? 'Pause' : 'Slideshow'}</button>
              <button type="button" onClick={() => void toggleViewerFullscreen()} aria-label={viewerFullscreen ? 'Exit full screen' : 'View full screen'}>{viewerFullscreen ? 'Exit full screen' : 'Full screen'}</button>
            </div>
            <div className="media-photo-canvas"><img key={`${selectedMedia.id}-${viewerRetry}`} src={viewerOriginalUrl ?? selectedMedia.image} alt={selectedMedia.alt} style={{ transform: `scale(${zoom})` }} onError={() => setViewerError(true)} />{viewerError && <div className="media-viewer-error" role="alert"><strong>Photograph unavailable.</strong><span>Try reloading the preview or close this viewer.</span><button type="button" onClick={() => { setViewerError(false); if (archive) openMedia(selectedMedia.id); else setViewerRetry((value) => value + 1) }}>Retry</button></div>}</div>
          </>}
          {selectedMedia.kind === 'video' && selectedMedia.videoSrc && <video ref={videoPlayerRef} key={`${selectedMedia.id}-${viewerRetry}`} className="media-native-player" controls playsInline preload="none" poster={selectedMedia.image} aria-label={`Play video: ${selectedMedia.title}`} onError={() => setViewerError(true)} onCanPlay={() => setViewerError(false)}><source src={selectedMedia.videoSrc} type={selectedMedia.mimeType === 'video/quicktime' ? undefined : selectedMedia.mimeType} />Your browser does not support video playback.</video>}
          {selectedMedia.kind === 'video' && !selectedMedia.videoSrc && googleDrivePreviewUrl(selectedMedia.externalVideoUrl ?? '') ? <iframe className="media-drive-embed" src={googleDrivePreviewUrl(selectedMedia.externalVideoUrl ?? '')!} title={`Play ${selectedMedia.title} from Google Drive`} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation" /> : selectedMedia.kind === 'video' && !selectedMedia.videoSrc && <div className="media-external-video-placeholder">{selectedMedia.thumbnail && <img src={selectedMedia.thumbnail} alt="" /> }<span aria-hidden="true">▷</span><p>{selectedMedia.thumbnail ? 'External full-length recording' : 'Video recording'}</p></div>}
          {selectedMedia.kind === 'audio' && <div className="media-audio-canvas"><span aria-hidden="true">♫</span><p>{archive ? 'Audio recording' : 'Generated sample recording'}</p>{selectedMedia.audioSrc && <audio ref={audioPlayerRef} key={`${selectedMedia.id}-${viewerRetry}`} controls preload="none" src={selectedMedia.audioSrc} aria-label={`Play audio: ${selectedMedia.title}`} onError={() => setViewerError(true)} onCanPlay={() => setViewerError(false)}>Your browser does not support audio playback.</audio>}</div>}
          {viewerError && selectedMedia.kind !== 'photo' && <div className="media-viewer-error media-player-error" role="alert"><strong>{kindLabel[selectedMedia.kind]} unavailable.</strong><span>The sample media could not be played.</span><button type="button" onClick={() => { setViewerError(false); setViewerRetry((value) => value + 1) }}>Retry playback</button></div>}
        </div>
        <div className="media-dialog-content"><p className="eyebrow">{kindIcon[selectedMedia.kind]} {kindLabel[selectedMedia.kind]} · {archive ? 'private archive' : 'synthetic example'}</p><h2 id="media-dialog-title">{selectedMedia.title}</h2><p id="media-dialog-description" className="media-viewer-description">{selectedMedia.description}</p>
          {selectedMedia.kind === 'video' && selectedMedia.externalVideoUrl && <a className="media-primary media-watch-full" href={selectedMedia.externalVideoUrl} target="_blank" rel="noopener noreferrer">Open in {googleDrivePreviewUrl(selectedMedia.externalVideoUrl) ? 'Google Drive' : 'video provider'} <span>↗</span></a>}
          {selectedMedia.kind === 'photo' && <p className="media-keyboard-hint">Keyboard: ← / → browse · + / − zoom · 0 reset · Esc close</p>}
          {selectedMedia.story && <section className="media-story-note"><p className="eyebrow">Scrapbook story</p><p>{selectedMedia.story}</p></section>}
          <dl><div><dt>Date</dt><dd>{selectedMedia.dateLabel}{selectedMedia.datePrecision === 'approximate' && <small> Approximate date</small>}{selectedMedia.datePrecision === 'unknown' && <small> Date not recorded</small>}</dd></div><div><dt>Location</dt><dd>{selectedMedia.location || 'Location unknown'}</dd></div><div><dt>Album</dt><dd>{albums.find((album) => album.id === selectedMedia.albumId)?.title ?? 'Unsorted'}</dd></div><div><dt>Family members</dt><dd>{selectedMedia.people.length ? archive ? selectedMedia.people.map((person, index) => { const id = selectedMedia.personIds?.[index] ?? archive.people.find((entry) => entry.name === person)?.id; return <span key={`${person}-${id}`}>{index > 0 && ', '}{id ? <button className="media-person-link" type="button" onClick={() => { closeViewer(); archive.onPersonClick(id) }}>{person}</button> : person}</span> }) : selectedMedia.people.join(', ') : 'No person tagged'}</dd></div></dl>
          {archive && <div className="media-associated-events"><strong>Family events</strong>{archive.events.filter((event) => (selectedMedia.eventIds ?? []).includes(event.id)).map((event) => <span key={event.id}>{event.title} · {event.dateLabel}</span>)}{archive.canEdit && <details><summary>Link an event</summary>{archive.events.map((event) => <label key={event.id}><input type="checkbox" checked={(selectedMedia.eventIds ?? []).includes(event.id)} onChange={(e) => void toggleEvent(selectedMedia.id, event.id, e.target.checked)} />{event.title} <small>{event.type} · {event.dateLabel}</small></label>)}</details>}</div>}
          {archive?.canEdit && <section className="media-archive-editor" aria-label="Edit media record"><h3>Archive record</h3><label>Title<input value={editTitle} onChange={(event) => setEditTitle(event.target.value)} maxLength={180} /></label><label>Description<textarea value={editDescription} onChange={(event) => setEditDescription(event.target.value)} rows={3} /></label><label>Historical story<textarea value={editStory} onChange={(event) => setEditStory(event.target.value)} rows={4} /></label><label>Date description<input value={editDate} onChange={(event) => setEditDate(event.target.value)} placeholder="e.g. Around 1910 or between 1920 and 1925" /></label><label>Recorded date<input type="date" value={editDateValue} onChange={(event) => setEditDateValue(event.target.value)} /></label><label>Date precision<select value={editPrecision} onChange={(event) => setEditPrecision(event.target.value)}><option value="unknown">Unknown</option><option value="exact">Exact</option><option value="approximate">Approximate</option><option value="before">Before</option><option value="after">After</option><option value="between">Between</option><option value="year">Year only</option></select></label><label>Location<select value={editLocation} onChange={(event) => setEditLocation(event.target.value)}><option value="">Location unknown</option>{archive.locations.map((location) => <option key={location.id} value={location.id}>{location.label}{location.placeText ? ` · ${location.placeText}` : ''}</option>)}</select></label>{selectedMedia.kind === 'video' && <label>Full-length Google Drive or Dropbox URL<input type="url" value={editExternalVideoUrl} onChange={(event) => setEditExternalVideoUrl(event.target.value)} placeholder="https://drive.google.com/file/d/…" /><small>Leave blank to remove the full-length link. The stored clip remains unchanged.</small></label>}<label>Website access<select value={editSensitivity} onChange={(event) => setEditSensitivity(event.target.value)}><option value="sensitive">Administrators only</option><option value="general">Active family members</option></select></label><label className="media-check-row"><input type="checkbox" checked={Boolean(selectedMedia.unidentified)} onChange={(event) => void archive.onSetUnidentified(selectedMedia.id, event.target.checked).then(() => setMedia((current) => current.map((item) => item.id === selectedMedia.id ? { ...item, unidentified: event.target.checked } : item))).catch((error: Error) => setEditError(error.message))} />Contains unidentified person(s)</label>{selectedMedia.kind === 'photo' && selectedMedia.people.length > 0 && <label>Set profile photograph for<select defaultValue="" onChange={(event) => { if (event.target.value) void archive.onSetProfilePicture(selectedMedia.id, event.target.value).then(() => setEditStatus('Profile photograph saved locally.')).catch((error: Error) => setEditError(error.message)) }}><option value="">Choose a tagged family member</option>{archive.people.filter((person) => (selectedMedia.personIds ?? []).includes(person.id)).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>}{editError && <p role="alert" className="media-inline-error">{editError}</p>}{editStatus && <p role="status" className="media-save-status">{editStatus}</p>}<button type="button" className="media-primary" disabled={saving} onClick={() => void saveArchiveMetadata()}>{saving ? 'Saving…' : 'Save archive details'} <span>↗</span></button></section>}
          {canDownload && (selectedMedia.kind === 'photo' ? viewerOriginalUrl ?? (!archive ? selectedMedia.image : null) : originalSource(selectedMedia)) && <a className="media-download-button" href={selectedMedia.kind === 'photo' ? viewerOriginalUrl ?? selectedMedia.image : originalSource(selectedMedia)} download={downloadFilename(selectedMedia)} aria-label={`Download original ${kindLabel[selectedMedia.kind].toLowerCase()}: ${selectedMedia.title}`}>↓ Download original</a>}
          {!canDownload && <p className="media-download-restricted" role="note">Download is not available for this account.</p>}
          {selectedMedia.kind === 'video' && !archive && <p className="media-preview-note"><strong>Synthetic video sample.</strong> This generated clip is illustrative and contains no family footage.</p>}
          {selectedMedia.kind === 'audio' && !archive && <p className="media-preview-note"><strong>Synthetic audio sample.</strong> A short generated tone with no speech.</p>}
        </div>
      </section>
    </div>}
  </main>
}
