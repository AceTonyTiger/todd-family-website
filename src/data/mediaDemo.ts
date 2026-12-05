export type MediaKind = 'photo' | 'video' | 'audio'
export type MediaDatePrecision = 'exact' | 'approximate' | 'unknown'

export type MediaItem = {
  id: string
  kind: MediaKind
  title: string
  description: string
  image: string
  thumbnail?: string
  alt: string
  albumId: string
  dateLabel: string
  datePrecision: MediaDatePrecision
  year?: number
  location: string
  people: string[]
  addedAt: string
  story?: string
  duration?: string
  audioSrc?: string
  videoSrc?: string
  personIds?: string[]
  eventIds?: string[]
  locationId?: string | null
  dateText?: string
  dateValue?: string
  unidentified?: boolean
  originalUrl?: string
  mimeType?: string
  externalVideoUrl?: string
  hasPrivateOriginal?: boolean
  sensitivity?: 'general' | 'sensitive' | 'child'
  originalFilename?: string
}

export type MediaAlbum = { id: string; title: string; description: string }

export const demoMediaAlbums: MediaAlbum[] = [
  { id: 'album-places', title: 'Places & landscapes', description: 'Fictional views kept for the scrapbook.' },
  { id: 'album-moments', title: 'Example family moments', description: 'Synthetic people and sample memories.' },
  { id: 'album-recordings', title: 'Sound & moving image', description: 'A small media format showcase.' },
]

const tone = '/media/synthetic-tone.wav'

export const demoMediaItems: MediaItem[] = [
  {
    id: 'media-001', kind: 'photo', title: 'Morning across the loch',
    description: 'A quiet fictional landscape study in early light.', image: '/images/highlands-dawn.jpg',
    alt: 'Misty Highland mountains above a loch at sunrise', albumId: 'album-places',
    dateLabel: 'c. 1930s', datePrecision: 'approximate', year: 1930, location: 'Loch Example, Scotland', people: ['Morgan Example', 'Rowan Sample'], addedAt: '2026-10-04T09:30:00Z',
    story: 'The sample caption describes a still morning when the water was nearly mirror-calm. This is invented demonstration text, not family history.',
  },
  {
    id: 'media-002', kind: 'photo', title: 'The old town at blue hour',
    description: 'An illustrative city view, included as a sample photograph.', image: '/images/edinburgh-blue-hour.jpg',
    alt: 'Edinburgh Old Town and castle at blue hour', albumId: 'album-places',
    dateLabel: 'Date unknown', datePrecision: 'unknown', location: 'Edinburgh, Scotland', people: [], addedAt: '2026-07-19T12:00:00Z',
  },
  {
    id: 'media-003', kind: 'photo', title: 'A cottage beside the water',
    description: 'A fictional place card for exploring album and location filters.', image: '/images/highland-cottage.jpg',
    alt: 'Stone cottage beside a Highland loch', albumId: 'album-moments',
    dateLabel: '14 June 1954', datePrecision: 'exact', year: 1954, location: 'Glen Sample, Scotland', people: ['Rowan Sample', 'Avery Fiction'], addedAt: '2026-09-11T08:15:00Z',
    story: 'In this fictional scrapbook note, two cousins pause by the cottage path after a summer walk.',
  },
  {
    id: 'media-004', kind: 'video', title: 'A walk along the coast',
    description: 'Synthetic home-movie card with an illustrative still; no family footage.', image: '/images/skye-coast.jpg',
    alt: 'Rugged island coastline beneath low clouds', albumId: 'album-recordings',
    dateLabel: 'c. 1960s', datePrecision: 'approximate', year: 1960, location: 'Island Example, Scotland', people: ['Morgan Example', 'Avery Fiction'], duration: '00:03', addedAt: '2026-11-05T10:00:00Z', videoSrc: '/media/synthetic-coast-film.webm',
  },
  {
    id: 'media-005', kind: 'audio', title: 'A little synthetic tune',
    description: 'A short generated tone for testing audio cards and controls. It contains no speech.', image: '/images/highland-cottage.jpg',
    alt: 'Illustrative cottage artwork for a synthetic audio sample', albumId: 'album-recordings',
    dateLabel: 'Date unknown', datePrecision: 'unknown', location: 'Unspecified', people: ['Jamie Placeholder'], duration: '00:03', audioSrc: tone, addedAt: '2026-10-30T14:10:00Z',
  },
  {
    id: 'media-006', kind: 'photo', title: 'Westward light',
    description: 'A sample coast photograph with no identified people.', image: '/images/skye-coast.jpg',
    alt: 'Rugged Isle of Skye coastline beneath low clouds', albumId: 'album-places',
    dateLabel: 'c. 1910s', datePrecision: 'approximate', year: 1910, location: 'Island Example, Scotland', people: [], addedAt: '2026-06-02T07:40:00Z',
  },
  {
    id: 'media-007', kind: 'video', title: 'Clouds over the hills',
    description: 'A video preview card using a generated landscape poster.', image: '/images/highlands-dawn.jpg',
    alt: 'Low cloud over a Highland loch', albumId: 'album-recordings',
    dateLabel: 'Date unknown', datePrecision: 'unknown', location: 'Loch Example, Scotland', people: ['Rowan Sample'], duration: '00:03', addedAt: '2026-11-11T16:20:00Z', videoSrc: '/media/synthetic-coast-film.webm',
  },
  {
    id: 'media-008', kind: 'audio', title: 'Room tone sample',
    description: 'A second synthetic tone used to demonstrate recordings with unknown dates.', image: '/images/edinburgh-blue-hour.jpg',
    alt: 'Illustrative Edinburgh artwork for a synthetic audio sample', albumId: 'album-recordings',
    dateLabel: 'c. 1970s', datePrecision: 'approximate', year: 1970, location: 'Edinburgh, Scotland', people: ['Avery Fiction'], duration: '00:03', audioSrc: tone, addedAt: '2026-08-27T11:05:00Z',
  },
]

export const demoMediaPeople = ['Morgan Example', 'Rowan Sample', 'Avery Fiction', 'Jamie Placeholder']
