export type TimelineDate = { event_date: string | null; event_date_end?: string | null; event_date_text?: string | null; event_date_precision?: string }

export function timelineYear(date: TimelineDate) {
  if (date.event_date) {
    const value = Number(date.event_date.slice(0, 4))
    return Number.isFinite(value) && value > 0 ? value : null
  }
  const text = date.event_date_text?.trim() ?? ''
  // Historical text may use c. 1800, circa 1800, or a partial date.
  const match = text.match(/(?:^|\D)(\d{3,4})(?:\D|$)/)
  return match ? Number(match[1]) : null
}

export function timelineDateLabel(date: TimelineDate) {
  if (date.event_date_text?.trim()) return date.event_date_text.trim()
  if (!date.event_date) return 'Date not recorded'
  const year = date.event_date.slice(0, 4)
  const month = date.event_date.slice(5, 7)
  const day = date.event_date.slice(8, 10)
  if (date.event_date_precision === 'year') return year
  if (date.event_date_precision === 'month') return `${new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(Number(year), Number(month) - 1, 1)))} ${year}`
  if (date.event_date_precision === 'approximate') return `c. ${year}`
  if (date.event_date_precision === 'before') return `Before ${year}`
  if (date.event_date_precision === 'after') return `After ${year}`
  if (date.event_date_precision === 'between' && date.event_date_end) return `${year}–${date.event_date_end.slice(0, 4)}`
  return `${day}/${month}/${year}`
}

export function timelineEventIcon(type: string) {
  const key = type.toLocaleLowerCase()
  if (key.includes('birth')) return '✳'
  if (key.includes('marriage') || key.includes('wedding') || key.includes('partnership') || key.includes('anniversary')) return '♡'
  if (key.includes('death') || key.includes('remembrance')) return '✝'
  if (key.includes('divorce') || key.includes('separation')) return '⌁'
  if (key.includes('residence') || key.includes('migration')) return '⌖'
  if (key.includes('education')) return '✎'
  if (key.includes('occupation') || key.includes('military')) return '✦'
  return '◆'
}

export function selectTimelineRange(events: Array<{ year: number | null }>, century: string, decade: string) {
  return events.filter(({ year }) => {
    if (year === null) return century === 'all' && decade === 'all'
    if (century !== 'all' && Math.floor((year - 1) / 100) !== Number(century)) return false
    if (decade !== 'all' && Math.floor(year / 10) !== Number(decade)) return false
    return true
  })
}

export function dedupeUpcomingDates<T extends { id: string; event_type: string; person_ids: string[]; date_key: string }>(events: T[]) {
  const keys = new Set<string>()
  return events.filter(event => {
    const kind = event.event_type.toLowerCase()
    if (!['marriage', 'wedding', 'anniversary', 'death', 'remembrance'].some(value => kind.includes(value))) return true
    const key = `${kind.includes('death') || kind.includes('remembrance') ? 'remembrance' : 'anniversary'}:${[...event.person_ids].sort().join('|')}:${event.date_key}`
    if (keys.has(key)) return false
    keys.add(key)
    return true
  })
}
