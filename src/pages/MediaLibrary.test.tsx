import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MediaLibrary } from './MediaLibrary'
import type { ArchiveMediaData } from './MediaLibrary'
import { demoMediaItems } from '../data/mediaDemo'

afterEach(cleanup)

describe('synthetic media library', () => {
  it('shows authorised external-only video links and hides administrator controls from read-only views', () => {
    const refreshOriginal = vi.fn(async () => 'https://private.invalid/clip.mp4')
    const archive = {
      items: [], albums: [], people: [], events: [], locations: [], reviews: [], canEdit: false,
      onSync: vi.fn(), onPersonClick: vi.fn(), onUpdate: vi.fn(), onTogglePerson: vi.fn(), onToggleEvent: vi.fn(),
      onSetUnidentified: vi.fn(), onSetProfilePicture: vi.fn(), onCreateAlbum: vi.fn(), onAssignAlbum: vi.fn(),
      onResolveTag: vi.fn(), onIgnoreTag: vi.fn(), onRefreshPreview: vi.fn(), onRefreshOriginal: refreshOriginal,
    } as unknown as ArchiveMediaData
    const externalVideo = { ...demoMediaItems.find((item) => item.kind === 'video')!, id: 'external-video', title: 'External recording', thumbnail: '/images/skye-coast.jpg', videoSrc: undefined, hasPrivateOriginal: false, externalVideoUrl: 'https://drive.google.com/file/d/synthetic/view' }
    render(<MediaLibrary initialType="video" items={[externalVideo]} archive={archive} />)
    expect(screen.queryByRole('button', { name: /add external video/i })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open video: External recording' }))
    expect(refreshOriginal).not.toHaveBeenCalled()
    expect(screen.getByTitle('Play External recording from Google Drive')).toHaveAttribute('src', 'https://drive.google.com/file/d/synthetic/preview')
    const watch = screen.getByRole('link', { name: /open in google drive/i })
    expect(watch).toHaveAttribute('href', externalVideo.externalVideoUrl)
    expect(watch).toHaveAttribute('target', '_blank')
    expect(watch).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('offers external video management only for administrator media controls', () => {
    const archive = {
      items: [], albums: [], people: [], events: [], locations: [], reviews: [], canEdit: true,
      onSync: vi.fn(), onPersonClick: vi.fn(), onUpdate: vi.fn(), onTogglePerson: vi.fn(), onToggleEvent: vi.fn(),
      onSetUnidentified: vi.fn(), onSetProfilePicture: vi.fn(), onCreateAlbum: vi.fn(), onAssignAlbum: vi.fn(),
      onResolveTag: vi.fn(), onIgnoreTag: vi.fn(), onRefreshPreview: vi.fn(), onRefreshOriginal: vi.fn(),
    } as unknown as ArchiveMediaData
    render(<MediaLibrary archive={archive} />)
    fireEvent.click(screen.getByRole('button', { name: /add external video/i }))
    expect(screen.getByRole('form', { name: 'Add external video form' })).toBeInTheDocument()
    expect(screen.getByLabelText(/short edited preview/i)).toHaveAttribute('type', 'file')
  })

  it('shows direct multi-file upload only to archive editors and previews selected files', async () => {
    const onUploadMedia = vi.fn(async () => ({ items: [], duplicates: [] }))
    const archive = {
      items: [], albums: [], people: [{ id: 'person-1', name: 'Sample Relative', searchNames: [], birthYear: 1950 }],
      events: [], locations: [], reviews: [], canEdit: true, onUploadMedia,
      onSync: vi.fn(), onPersonClick: vi.fn(), onUpdate: vi.fn(), onTogglePerson: vi.fn(), onToggleEvent: vi.fn(),
      onSetUnidentified: vi.fn(), onSetProfilePicture: vi.fn(), onCreateAlbum: vi.fn(), onAssignAlbum: vi.fn(),
      onResolveTag: vi.fn(), onIgnoreTag: vi.fn(), onRefreshPreview: vi.fn(), onRefreshOriginal: vi.fn(),
    } as unknown as ArchiveMediaData
    render(<MediaLibrary archive={archive} />)
    fireEvent.click(screen.getByRole('button', { name: /upload media/i }))
    const form = screen.getByRole('form', { name: 'Upload media form' })
    const file = new File(['synthetic image bytes'], 'synthetic-image.png', { type: 'image/png' })
    fireEvent.change(within(form).getByLabelText('Choose photographs or video files'), { target: { files: [file] } })
    expect(await screen.findByAltText('Preview of synthetic-image.png')).toBeInTheDocument()
    expect(within(form).getByText(/64 MB.*15 MB/i)).toBeInTheDocument()
    expect(within(form).getByLabelText('Date precision')).toHaveValue('unknown')
    expect(within(form).getByRole('group', { name: 'Associate family members' })).toHaveTextContent('Sample Relative')
    expect(onUploadMedia).not.toHaveBeenCalled()
  })

  it('keeps private gallery cards on thumbnails and requests the original only when opened', async () => {
    const original = 'https://private.invalid/full-resolution.jpg'
    const photo = { ...demoMediaItems.find((item) => item.kind === 'photo')!, id: 'private-photo', image: 'https://private.invalid/thumbnail.jpg', thumbnail: 'https://private.invalid/thumbnail.jpg', hasPrivateOriginal: true }
    const refreshOriginal = vi.fn(async () => original)
    const archive = {
      items: [photo], albums: [], people: [], events: [], locations: [], reviews: [], canEdit: false,
      onSync: vi.fn(), onPersonClick: vi.fn(), onUpdate: vi.fn(), onTogglePerson: vi.fn(), onToggleEvent: vi.fn(),
      onSetUnidentified: vi.fn(), onSetProfilePicture: vi.fn(), onCreateAlbum: vi.fn(), onAssignAlbum: vi.fn(),
      onResolveTag: vi.fn(), onIgnoreTag: vi.fn(), onRefreshPreview: vi.fn(), onRefreshOriginal: refreshOriginal,
    } as unknown as ArchiveMediaData
    render(<MediaLibrary items={[photo]} archive={archive} />)
    const thumbnail = document.querySelector<HTMLImageElement>('.media-card-image img')
    expect(thumbnail).toHaveAttribute('src', photo.thumbnail)
    expect(thumbnail).toHaveAttribute('loading', 'lazy')
    expect(refreshOriginal).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: new RegExp(`Open photograph: ${photo.title}`) }))
    await waitFor(() => expect(refreshOriginal).toHaveBeenCalledWith(photo.id))
    await waitFor(() => expect(document.querySelector('.media-photo-canvas img')).toHaveAttribute('src', original))
    expect(document.querySelector('.media-card-image img')).toHaveAttribute('src', photo.thumbnail)
  })

  it('shows distinct media kinds, sample totals, unknown dates, and a real audio preview', () => {
    render(<MediaLibrary />)
    expect(screen.getByRole('heading', { name: /photographs, films/i })).toBeInTheDocument()
    expect(document.querySelector('.media-heading-aside strong')).toHaveTextContent('8')
    expect(screen.getByText('sample items')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /photographs 4/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /films & video 2/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /audio 2/i })).toBeInTheDocument()
    expect(screen.getAllByText('Date unknown').length).toBeGreaterThan(0)
    expect(screen.getByText('c. 1930s')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /open audio: a little synthetic tune/i }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'A little synthetic tune' })).toBeInTheDocument()
    expect(document.querySelector('audio')).toHaveAttribute('src', '/media/synthetic-tone.wav')
  })

  it('filters by kind, person, date and location and switches between grid and list', () => {
    render(<MediaLibrary />)
    fireEvent.click(screen.getByRole('button', { name: /films & video/i }))
    expect(screen.getByText('2 items')).toBeInTheDocument()
    expect(screen.getByText('A walk along the coast')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Filter by family member'), { target: { value: 'Rowan Sample' } })
    expect(screen.getByText('1 item')).toBeInTheDocument()
    expect(screen.getByText('Clouds over the hills')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Filter by date'), { target: { value: 'unknown' } })
    expect(screen.getByText('1 item')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Filter by location'), { target: { value: 'Loch Example, Scotland' } })
    expect(screen.getByText('Clouds over the hills')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'List view' }))
    expect(screen.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true')
    expect(document.querySelector('.media-items.is-list')).toBeInTheDocument()
  })

  it('creates albums and can organize a media item into one', () => {
    render(<MediaLibrary />)
    fireEvent.click(screen.getByRole('button', { name: /create album/i }))
    const form = screen.getByRole('form', { name: 'Create album form' })
    fireEvent.change(within(form).getByLabelText(/album name/i), { target: { value: 'Example archive box' } })
    fireEvent.change(within(form).getByLabelText(/description/i), { target: { value: 'A local synthetic album.' } })
    fireEvent.click(within(form).getByRole('button', { name: /create album/i }))
    expect(screen.getByRole('button', { name: /example archive box/i })).toBeInTheDocument()

    const itemAlbum = screen.getByLabelText('Album for Morning across the loch')
    const newAlbumOption = Array.from(itemAlbum.querySelectorAll('option')).find((option) => option.textContent === 'Example archive box')
    expect(newAlbumOption).toBeTruthy()
    fireEvent.change(itemAlbum, { target: { value: newAlbumOption!.value } })
    fireEvent.change(screen.getByLabelText('Filter by album'), { target: { value: newAlbumOption!.value } })
    expect(screen.getByText('1 item')).toBeInTheDocument()
    expect(screen.getByText('Morning across the loch')).toBeInTheDocument()
  })

  it('sorts the collection by date, recent additions, and title', () => {
    render(<MediaLibrary />)
    const firstTitle = () => document.querySelector('.media-card-title')?.textContent
    expect(firstTitle()).toBe('Room tone sample')

    fireEvent.change(screen.getByLabelText('Sort media'), { target: { value: 'oldest' } })
    expect(firstTitle()).toBe('Westward light')
    fireEvent.change(screen.getByLabelText('Sort media'), { target: { value: 'recent' } })
    expect(firstTitle()).toBe('Clouds over the hills')
    fireEvent.change(screen.getByLabelText('Sort media'), { target: { value: 'alphabetical' } })
    expect(firstTitle()).toBe('A cottage beside the water')
  })

  it('supports multiple photo tags and updates the visible family-member labels', () => {
    render(<MediaLibrary />)
    const card = screen.getByRole('button', { name: 'Morning across the loch' }).closest<HTMLElement>('.media-card')!
    fireEvent.click(within(card).getByText(/tag family members/i))
    fireEvent.click(within(card).getByLabelText('Avery Fiction'))
    expect(within(card).getByText(/Morgan Example, Rowan Sample, Avery Fiction/)).toBeInTheDocument()
    expect(within(card).getByRole('checkbox', { name: 'Avery Fiction' })).toBeChecked()
  })

  it('opens a full-screen photo viewer with zoom, keyboard navigation and download', () => {
    render(<MediaLibrary />)
    fireEvent.click(screen.getByRole('button', { name: /open photograph: morning across the loch/i }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Morning across the loch' })).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByText('A quiet fictional landscape study in early light.')).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByText('c. 1930s')).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByText(/Morgan Example, Rowan Sample/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /download original photograph/i })).toHaveAttribute('download', 'morning-across-the-loch.jpg')

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByText('125%')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByRole('heading', { name: 'Westward light' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(screen.getByRole('heading', { name: 'Morning across the loch' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('plays synthetic video and audio with native controls, retry states and permission-aware downloads', () => {
    render(<MediaLibrary />)
    fireEvent.click(screen.getByRole('button', { name: /open video: a walk along the coast/i }))
    const video = screen.getByLabelText('Play video: A walk along the coast') as HTMLVideoElement
    expect(video.controls).toBe(true)
    expect(video.querySelector('source')).toHaveAttribute('src', '/media/synthetic-coast-film.webm')
    expect(screen.getByRole('link', { name: /download original video/i })).toHaveAttribute('download', 'a-walk-along-the-coast.webm')
    fireEvent.error(video)
    expect(screen.getByRole('alert')).toHaveTextContent(/video unavailable/i)
    fireEvent.click(screen.getByRole('button', { name: /retry playback/i }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close media viewer' }))

    const readOnly = render(<MediaLibrary canDownload={false} />)
    fireEvent.click(within(readOnly.container).getByRole('button', { name: /open audio: a little synthetic tune/i }))
    const audio = screen.getByLabelText('Play audio: A little synthetic tune') as HTMLAudioElement
    expect(audio.controls).toBe(true)
    expect(audio).toHaveAttribute('src', '/media/synthetic-tone.wav')
    expect(screen.getByText('Download is not available for this account.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /download original audio/i })).not.toBeInTheDocument()
    readOnly.unmount()
  })

  it('has loading, error, empty-collection and no-results states', () => {
    const loading = render(<MediaLibrary loadState="loading" />)
    expect(screen.getByText('Loading the media library…')).toBeInTheDocument()
    loading.unmount()

    const retry = vi.fn()
    const error = render(<MediaLibrary loadState="error" errorMessage="Synthetic load failure." onRetry={retry} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Synthetic load failure.')
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(retry).toHaveBeenCalledOnce()
    error.unmount()

    const empty = render(<MediaLibrary items={[]} />)
    expect(screen.getByText('Your media collection is ready.')).toBeInTheDocument()
    empty.unmount()

    render(<MediaLibrary />)
    fireEvent.change(screen.getByLabelText('Search media'), { target: { value: 'no such fictional record' } })
    expect(screen.getByText('No items match these filters.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /clear filters/i }))
    expect(screen.getByText('8 items')).toBeInTheDocument()
  })
  it('groups Finder tags by photograph and exposes confirmation controls with disambiguated people', async () => {
    const photo = { ...demoMediaItems[0], id: 'photo-review-fixture', originalFilename: 'sample-photo.jpg', people: ['Morgan Example'], personIds: ['person-1'] }
    const assign = vi.fn(async () => undefined)
    const ignore = vi.fn(async () => undefined)
    const archive = {
      items: [photo], albums: [], people: [
        { id: 'person-1', name: 'Morgan Example', searchNames: [], birthYear: 1940 },
        { id: 'person-2', name: 'Morgan Example', searchNames: ['Morgan Alternate'], birthYear: 1972 },
      ], events: [], locations: [], canEdit: true, reviews: [
        { id: 'tag-1', tag: 'family group', type: 'person', candidates: 2, candidateIds: ['person-1','person-2'], mediaId: photo.id, status: 'needs_review' },
        { id: 'tag-2', tag: 'garden', type: 'unknown', candidates: 0, candidateIds: [], mediaId: photo.id, status: 'needs_review' },
      ],
      onSync: vi.fn(), onPersonClick: vi.fn(), onUpdate: vi.fn(), onTogglePerson: vi.fn(), onToggleEvent: vi.fn(), onSetUnidentified: vi.fn(), onSetProfilePicture: vi.fn(), onCreateAlbum: vi.fn(), onAssignAlbum: vi.fn(), onResolveTag: assign, onIgnoreTag: ignore, onRefreshPreview: vi.fn(async () => photo.image), onRefreshOriginal: vi.fn(async () => photo.image),
    } as unknown as ArchiveMediaData
    render(<MediaLibrary items={[photo]} archive={archive} />)
    expect(screen.getByRole('heading', { name: 'Photo Albums — Tag Review' })).toBeInTheDocument()
    expect(screen.getAllByText('sample-photo.jpg')).toHaveLength(1)
    expect(screen.getByText('family group')).toBeInTheDocument()
    expect(screen.getByText('garden')).toBeInTheDocument()
    const selector = screen.getByLabelText('Family member for family group')
    expect(within(selector).getByRole('option', { name: /b. 1940/ })).toBeInTheDocument()
    expect(within(selector).getByRole('option', { name: /b. 1972/ })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Assign Person' })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Remove Tag' })).toHaveLength(2)
  })

})
