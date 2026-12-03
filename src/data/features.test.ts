import { describe, expect, it } from 'vitest'
import { features } from './features'

describe('agreed family feature categories', () => {
  it('keeps all 17 agreed categories in the modular registry', () => {
    const agreedCategoryIds = [
      'family-tree', 'photo-albums', 'home-movies', 'timeline', 'historical-archive',
      'family-map', 'remembering', 'family-recipes', 'family-events', 'family-stories',
      'time-capsule', 'noticeboard', 'family-statistics', 'personal-scrapbooks',
      'administration', 'privacy-security', 'future-ai',
    ]
    expect(features.map(({ id }) => id)).toEqual(expect.arrayContaining(agreedCategoryIds))
  })

  it('keeps Time Capsule and future AI disabled until backend protections/review exist', () => {
    expect(features.find(({ id }) => id === 'time-capsule')?.enabled).toBe(false)
    expect(features.find(({ id }) => id === 'future-ai')?.enabled).toBe(false)
  })
})
