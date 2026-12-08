import { describe, expect, it } from 'vitest'
import { dedupeUpcomingDates, timelineDateLabel, timelineYear } from './timeline'

describe('timeline historical dates and upcoming event handling', () => {
  it('uses approximate and partial date labels without inventing missing day or month values', () => {
    expect(timelineDateLabel({ event_date: '1890-01-01', event_date_precision: 'year' })).toBe('1890')
    expect(timelineDateLabel({ event_date: '1890-03-01', event_date_precision: 'month' })).toBe('March 1890')
    expect(timelineDateLabel({ event_date: '1890-01-01', event_date_precision: 'approximate' })).toBe('c. 1890')
    expect(timelineDateLabel({ event_date: null, event_date_text: 'about 1870', event_date_precision: 'approximate' })).toBe('about 1870')
    expect(timelineDateLabel({ event_date: null, event_date_precision: 'unknown' })).toBe('Date not recorded')
  })

  it('extracts only a supported year from exact dates or clear date text', () => {
    expect(timelineYear({ event_date: '1900-05-04' })).toBe(1900)
    expect(timelineYear({ event_date: null, event_date_text: 'c. 1745' })).toBe(1745)
    expect(timelineYear({ event_date: null, event_date_text: 'date unknown' })).toBeNull()
  })

  it('keeps one upcoming marriage or remembrance for the same people and date', () => {
    const items = [
      { id: 'a', event_type: 'marriage', person_ids: ['p1', 'p2'], date_key: '06-01' },
      { id: 'b', event_type: 'wedding', person_ids: ['p2', 'p1'], date_key: '06-01' },
      { id: 'c', event_type: 'death', person_ids: ['p1'], date_key: '11-08' },
      { id: 'd', event_type: 'remembrance', person_ids: ['p1'], date_key: '11-08' },
    ]
    expect(dedupeUpcomingDates(items).map(item => item.id)).toEqual(['a', 'c'])
  })
})
