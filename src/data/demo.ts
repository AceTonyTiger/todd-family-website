// All content is fictional demonstration copy and all photos are generated placeholders.
// The hero media object is the future admin-selectable media slot (image now; optional video later).
export type HeroMedia = { kind: 'image' | 'video'; src: string; poster?: string; alt: string }

export const heroMedia: HeroMedia = {
  kind: 'image',
  src: '/images/highlands-dawn.jpg',
  alt: 'A misty Highland loch at dawn',
}

export const demoPhotos = [
  { title: 'A Highland morning', detail: 'A quiet place beneath the hills.', label: 'Illustrative place · Highlands', image: '/images/highlands-dawn.jpg', alt: 'Misty Highland mountains above a loch at sunrise' },
  { title: 'The old town at dusk', detail: 'Stone streets glow in the evening.', label: 'Illustrative place · Edinburgh', image: '/images/edinburgh-blue-hour.jpg', alt: 'Edinburgh Old Town and castle at blue hour' },
  { title: 'Beside the water', detail: 'A cottage looking out across the loch.', label: 'Illustrative place · Highlands', image: '/images/highland-cottage.jpg', alt: 'Stone cottage beside a Highland loch' },
  { title: 'Westward light', detail: 'Clouds rolling over the island coast.', label: 'Illustrative place · Skye', image: '/images/skye-coast.jpg', alt: 'Rugged Isle of Skye coastline beneath low clouds' },
]

export const demoMoments = {
  onThisDay: { date: 'An example day in the archive', text: 'A small moment from the past can make today feel a little closer to those who came before.' },
  birthday: { date: '12 December', person: 'Demonstration entry', text: 'Upcoming birthday · fictional placeholder' },
  story: { title: 'The stories we carry with us', text: 'Some stories live in a well-worn path, a familiar view, or the way a favourite tale is told.' },
}
