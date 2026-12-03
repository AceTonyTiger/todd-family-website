export type Feature = { id: string; label: string; icon: string; description: string; image: string; enabled: boolean; status: 'in development' | 'planned' }

// Frontend visibility only. Backend authorization must control all sensitive data access.
export const features: Feature[] = [
  { id: 'home', label: 'Home', icon: '⌂', description: 'A welcome page for the family archive.', image: '/images/highlands-dawn.jpg', enabled: true, status: 'in development' },
  { id: 'family-tree', label: 'Family Tree', icon: '♧', description: 'Explore relationships and ancestry across generations.', image: '/images/highlands-dawn.jpg', enabled: true, status: 'in development' },
  { id: 'family-members', label: 'Family Members', icon: '◉', description: 'Discover individual profiles and life stories.', image: '/images/highland-cottage.jpg', enabled: true, status: 'in development' },
  { id: 'photo-albums', label: 'Photo Albums', icon: '▧', description: 'Browse photographs by album, year and place.', image: '/images/edinburgh-blue-hour.jpg', enabled: true, status: 'in development' },
  { id: 'home-movies', label: 'Home Movies', icon: '▷', description: 'Keep family films, interviews and recordings together.', image: '/images/skye-coast.jpg', enabled: true, status: 'in development' },
  { id: 'family-stories', label: 'Family Stories', icon: '✎', description: 'Memories, traditions and letters for the future.', image: '/images/highland-cottage.jpg', enabled: true, status: 'in development' },
  { id: 'family-history', label: 'Family History', icon: '⌂', description: 'A dedicated long-form account of the Todd family heritage.', image: '/images/highlands-dawn.jpg', enabled: true, status: 'in development' },
  { id: 'timeline', label: 'Timeline', icon: '◷', description: 'See family milestones alongside the wider world.', image: '/images/edinburgh-blue-hour.jpg', enabled: true, status: 'in development' },
  { id: 'historical-archive', label: 'Historical Archive', icon: '▤', description: 'Preserve documents, records and their sources.', image: '/images/highlands-dawn.jpg', enabled: true, status: 'in development' },
  { id: 'family-map', label: 'Family Map', icon: '⌖', description: 'Trace the homes and places that shaped family life.', image: '/images/skye-coast.jpg', enabled: true, status: 'in development' },
  { id: 'remembering', label: 'Remembering', icon: '♡', description: 'Celebrate the lives and memories of loved ones.', image: '/images/edinburgh-blue-hour.jpg', enabled: true, status: 'in development' },
  { id: 'family-recipes', label: 'Family Recipes', icon: '♨', description: 'Collect treasured recipes and the stories behind them.', image: '/images/highland-cottage.jpg', enabled: true, status: 'in development' },
  { id: 'family-events', label: 'Family Events', icon: '▦', description: 'Keep gatherings, birthdays and anniversaries close.', image: '/images/skye-coast.jpg', enabled: true, status: 'in development' },
  { id: 'time-capsule', label: 'Time Capsule', icon: '⌛', description: 'Leave a message for the generations to come.', image: '/images/highlands-dawn.jpg', enabled: false, status: 'planned' },
  { id: 'noticeboard', label: 'Noticeboard', icon: '▱', description: 'Share news and questions with the family.', image: '/images/edinburgh-blue-hour.jpg', enabled: true, status: 'in development' },
  { id: 'family-statistics', label: 'Family Statistics', icon: '▥', description: 'A unified view of the generations and memories in the Todd family archive.', image: '/images/skye-coast.jpg', enabled: true, status: 'planned' },
  { id: 'personal-scrapbooks', label: 'Personal Scrapbooks', icon: '▧', description: 'A personal place to gather approved photographs and memories.', image: '/images/highland-cottage.jpg', enabled: true, status: 'in development' },
  { id: 'administration', label: 'Administration', icon: '⚙', description: 'Manage invitations, permissions and the family archive.', image: '/images/highland-cottage.jpg', enabled: true, status: 'planned' },
  { id: 'privacy-security', label: 'Privacy and Security', icon: '◈', description: 'Review privacy guidance and account security information.', image: '/images/edinburgh-blue-hour.jpg', enabled: true, status: 'planned' },
  { id: 'future-ai', label: 'Future AI Features', icon: '✧', description: 'Reserved for future features after a separate review.', image: '/images/highlands-dawn.jpg', enabled: false, status: 'planned' },
]

export const featureById = (id: string) => features.find((feature) => feature.id === id)
