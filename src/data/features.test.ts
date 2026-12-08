import { describe, expect, it } from 'vitest'
import { features } from './features'

describe('family feature registry', () => {
  it('keeps active agreed categories in the modular registry', () => {
    const agreedCategoryIds = [
      'family-tree', 'photo-albums', 'home-movies', 'timeline',
      'family-map', 'family-recipes', 'family-stories',
      'time-capsule', 'noticeboard', 'family-statistics', 'personal-scrapbooks',
      'administration', 'privacy-security', 'future-ai',
    ]
    expect(features.map(({ id }) => id)).toEqual(expect.arrayContaining(agreedCategoryIds))
  })

  it('does not expose retired Historical Archive or Remembering pages', () => {
    expect(features.map(({ id }) => id)).not.toEqual(expect.arrayContaining(['historical-archive', 'remembering']))
  })

  it('integrates upcoming family events into the named Timeline feature', () => {
    expect(features.find(({ id }) => id === 'timeline')?.label).toBe('Family Timeline & Events')
    expect(features.map(({ id }) => id)).not.toContain('family-events')
  })

  it('keeps Time Capsule and future AI disabled until backend protections/review exist', () => {
    expect(features.find(({ id }) => id === 'time-capsule')?.enabled).toBe(false)
    expect(features.find(({ id }) => id === 'future-ai')?.enabled).toBe(false)
  })
})
