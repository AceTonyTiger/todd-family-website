import { describe, expect, it } from 'vitest'
import { formatResidenceSuggestion } from './ResidenceLocationPicker'

describe('Geoapify residence suggestion mapping', () => {
  it('maps address details, locality, postcode, region, country and coordinates', () => {
    const suggestion = formatResidenceSuggestion({
      lat: 55.9533,
      lon: -3.1883,
      formatted: '10 Example Street, Edinburgh EH1 1AA, United Kingdom',
      address_line1: '10 Example Street',
      address_line2: 'Edinburgh EH1 1AA, United Kingdom',
      housenumber: '10',
      street: 'Example Street',
      postcode: 'EH1 1AA',
      city: 'Edinburgh',
      state: 'Scotland',
      country: 'United Kingdom',
      result_type: 'building',
    }, 0)

    expect(suggestion?.draft).toMatchObject({
      label: 'Edinburgh',
      addressLine1: '10 Example Street',
      addressLine2: 'Edinburgh EH1 1AA, United Kingdom',
      street: 'Example Street',
      houseNumber: '10',
      postcode: 'EH1 1AA',
      region: 'Scotland',
      country: 'United Kingdom',
      latitude: '55.953300',
      longitude: '-3.188300',
    })
  })

  it('keeps a postcode-only result out of the town field', () => {
    const suggestion = formatResidenceSuggestion({
      lat: 55.95,
      lon: -3.19,
      formatted: 'EH1 1AA, Edinburgh, Scotland, United Kingdom',
      postcode: 'EH1 1AA',
      result_type: 'postcode',
      country: 'United Kingdom',
      state: 'Scotland',
    }, 0)

    expect(suggestion?.draft.label).toBe('')
    expect(suggestion?.draft.postcode).toBe('EH1 1AA')
    expect(suggestion?.draft.region).toBe('Scotland')
    expect(suggestion?.draft.country).toBe('United Kingdom')
    expect(suggestion?.draft.latitude).toBe('55.950000')
  })
})
