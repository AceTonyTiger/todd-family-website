import { useEffect, useMemo, useRef, useState } from 'react'
import { InteractiveFamilyMap } from './InteractiveFamilyMap'

export type AddressDisplayMode = 'town_country' | 'full_address'
export type ResidenceDraft = {
  label: string
  region: string
  country: string
  latitude: string
  longitude: string
  addressLine1: string
  addressLine2: string
  street: string
  houseNumber: string
  postcode: string
  formattedAddress: string
  addressDisplayMode: AddressDisplayMode
  mapZoom: number
}

export type ExistingResidence = ResidenceDraft & {
  id: string
  sensitivity?: string
  moderation_status?: string
}

type GeoapifyResult = {
  lat?: number
  lon?: number
  name?: string
  formatted?: string
  address_line1?: string
  address_line2?: string
  housenumber?: string
  street?: string
  postcode?: string
  city?: string
  town?: string
  village?: string
  suburb?: string
  county?: string
  state?: string
  country?: string
  result_type?: string
}

type Suggestion = { key: string; draft: ResidenceDraft; detail: string }

export const emptyResidenceDraft: ResidenceDraft = {
  label: '', region: '', country: '', latitude: '', longitude: '', addressLine1: '', addressLine2: '',
  street: '', houseNumber: '', postcode: '', formattedAddress: '', addressDisplayMode: 'town_country', mapZoom: 10,
}

const geocoderKey = (import.meta.env.VITE_GEOAPIFY_API_KEY as string | undefined)?.trim() ?? ''

const safeCoordinates = (latitude?: number, longitude?: number) => {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude! < -90 || latitude! > 90 || longitude! < -180 || longitude! > 180 || (latitude === 0 && longitude === 0)) return null
  return { latitude: Number(latitude).toFixed(6), longitude: Number(longitude).toFixed(6) }
}

export function formatResidenceSuggestion(result: GeoapifyResult, index: number): Suggestion | null {
  const coordinates = safeCoordinates(result.lat, result.lon)
  if (!coordinates) return null
  const locality = result.city || result.town || result.village || result.suburb || ''
  const label = locality
  if (!label && !result.formatted && !result.postcode && !result.address_line1) return null
  const resultType = (result.result_type ?? '').toLowerCase()
  const mapZoom = ['building', 'amenity'].includes(resultType) || result.housenumber ? 16 : result.street ? 14 : result.postcode ? 12 : 10
  const formattedAddress = result.formatted || [result.address_line1, result.address_line2].filter(Boolean).join(', ')
  const draft: ResidenceDraft = {
    ...emptyResidenceDraft,
    label,
    region: result.state || result.county || '',
    country: result.country || '',
    latitude: coordinates.latitude,
    longitude: coordinates.longitude,
    addressLine1: result.address_line1 || '',
    addressLine2: result.address_line2 || '',
    street: result.street || '',
    houseNumber: result.housenumber || '',
    postcode: result.postcode || '',
    formattedAddress,
    mapZoom,
  }
  return { key: `${formattedAddress}:${coordinates.latitude}:${coordinates.longitude}:${index}`, draft, detail: formattedAddress || [draft.region, draft.country].filter(Boolean).join(', ') }
}

function readableRequestError(status: number) {
  if (status === 401 || status === 403) return 'Geoapify rejected the address search key. Check its value and allowed website origins in Geoapify.'
  if (status === 429) return 'Geoapify’s free request limit was reached. Try again later.'
  if (status >= 500) return 'Geoapify address search is temporarily unavailable. Try again shortly.'
  return 'Address suggestions could not be loaded. Check the search and try again.'
}

export function ResidenceLocationPicker({
  value,
  onChange,
  existing = [],
  selectedExistingId = '',
  onExistingSelect,
  onSuggestionSelect,
  lockSelectedExistingDetails = false,
  id = 'residence-place',
}: {
  value: ResidenceDraft
  onChange: (value: ResidenceDraft) => void
  existing?: ExistingResidence[]
  selectedExistingId?: string
  onExistingSelect?: (id: string) => void
  onSuggestionSelect?: () => void
  lockSelectedExistingDetails?: boolean
  id?: string
}) {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const [loading, setLoading] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [open, setOpen] = useState(false)
  const [searchText, setSearchText] = useState(value.label)
  const cache = useRef(new Map<string, Suggestion[]>())
  const resultsId = `${id}-suggestions`
  const existingMatches = useMemo(() => {
    const query = searchText.trim().toLocaleLowerCase()
    if (query.length < 2) return []
    return existing.filter((place) => [place.label, place.formattedAddress, place.postcode, place.region, place.country].filter(Boolean).join(' ').toLocaleLowerCase().includes(query)).slice(0, 5)
  }, [existing, searchText])

  useEffect(() => {
    const query = searchText.trim()
    if (query.length < 2 || query.length > 160) { setSuggestions([]); setLoading(false); setSearchError(query.length > 160 ? 'Search is limited to 160 characters.' : ''); return }
    if (!geocoderKey) { setSuggestions([]); setLoading(false); setSearchError('Address search is not configured. Please contact the site administrator.'); return }
    const cacheKey = query.toLocaleLowerCase()
    const cached = cache.current.get(cacheKey)
    if (cached) { setSuggestions(cached); setSearchError(''); setLoading(false); return }
    const controller = new AbortController()
    setLoading(true); setSearchError('')
    const timer = window.setTimeout(async () => {
      try {
        const url = new URL('https://api.geoapify.com/v1/geocode/autocomplete')
        url.searchParams.set('text', query)
        url.searchParams.set('format', 'json')
        url.searchParams.set('limit', '7')
        url.searchParams.set('lang', 'en')
        url.searchParams.set('apiKey', geocoderKey)
        const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
        if (!response.ok) { setSuggestions([]); setSearchError(readableRequestError(response.status)); return }
        const payload = await response.json() as { results?: GeoapifyResult[] }
        const next = (payload.results ?? []).map(formatResidenceSuggestion).filter((item): item is Suggestion => Boolean(item))
        cache.current.set(cacheKey, next)
        setSuggestions(next); setSearchError(next.length ? '' : 'No matching address or place was found.')
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setSuggestions([]); setSearchError('Geoapify could not be reached. Check the connection and API key origin restrictions.')
      } finally { if (!controller.signal.aborted) setLoading(false) }
    }, 350)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [searchText])

  const chooseExisting = (place: ExistingResidence) => {
    onChange({ ...place }); setSearchText(place.label)
    onExistingSelect?.(place.id); setOpen(false); setSearchError('')
  }
  const chooseSuggestion = (suggestion: Suggestion) => {
    onChange(suggestion.draft); setSearchText(suggestion.draft.label || suggestion.draft.formattedAddress || suggestion.draft.postcode); onExistingSelect?.(''); onSuggestionSelect?.(); setOpen(false); setSearchError('')
  }

  return <div className="residence-place-fields">
    <label className="residence-place-query" htmlFor={id}>Search address, street, town, city or postcode
      <input id={id} type="search" autoComplete="off" role="combobox" aria-autocomplete="list" aria-expanded={open && (suggestions.length > 0 || existingMatches.length > 0)} aria-controls={resultsId} value={searchText} onFocus={() => setOpen(true)} onChange={(event) => { onExistingSelect?.(''); setSearchText(event.target.value); onChange({ ...emptyResidenceDraft, addressDisplayMode: value.addressDisplayMode }); setOpen(true) }} placeholder="Type an address, town or postcode" />
    </label>
    {open && (loading || suggestions.length > 0 || existingMatches.length > 0 || searchError) && <div className="residence-suggestions" id={resultsId} role="listbox" aria-label="Address suggestions">
      {loading && <p role="status">Searching worldwide addresses…</p>}
      {existingMatches.map((place) => <button type="button" role="option" aria-selected={selectedExistingId === place.id} key={`existing-${place.id}`} onMouseDown={(event) => event.preventDefault()} onClick={() => chooseExisting(place)}><strong>{place.formattedAddress || [place.label, place.region, place.country].filter(Boolean).join(', ')}</strong><small>Existing family residence · reuse this location</small></button>)}
      {suggestions.map((suggestion) => <button type="button" role="option" aria-selected={false} key={suggestion.key} onMouseDown={(event) => event.preventDefault()} onClick={() => chooseSuggestion(suggestion)}><strong>{suggestion.draft.formattedAddress || suggestion.draft.label}</strong><small>{[suggestion.draft.postcode, suggestion.draft.region, suggestion.draft.country].filter(Boolean).join(', ')}</small></button>)}
      {!loading && searchError && <p role="status">{searchError}</p>}
      {(suggestions.length > 0 || existingMatches.length > 0) && <small className="residence-attribution">Powered by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Geoapify</a> · © OpenStreetMap contributors</small>}
    </div>}
    <div className="residence-place-fields-row"><label>Town or city<input disabled={lockSelectedExistingDetails} value={value.label} onChange={(event) => { onChange({ ...value, label: event.target.value }); setSearchText(event.target.value) }} placeholder="Filled from suggestion" /></label><label>Postcode<input disabled={lockSelectedExistingDetails} value={value.postcode} onChange={(event) => onChange({ ...value, postcode: event.target.value })} placeholder="Filled from suggestion" /></label><label>Region<input disabled={lockSelectedExistingDetails} value={value.region} onChange={(event) => onChange({ ...value, region: event.target.value })} placeholder="State, province or region" /></label><label>Country<input disabled={lockSelectedExistingDetails} value={value.country} onChange={(event) => onChange({ ...value, country: event.target.value })} placeholder="Filled from suggestion" /></label></div>
    {(value.formattedAddress || value.addressLine1 || value.street) && <p className="residence-address-detail"><strong>Selected address</strong><span>{value.formattedAddress || [value.addressLine1, value.addressLine2].filter(Boolean).join(', ')}</span></p>}
    <label className="residence-address-visibility">Display to family members<select disabled={lockSelectedExistingDetails} value={value.addressDisplayMode} onChange={(event) => onChange({ ...value, addressDisplayMode: event.target.value as AddressDisplayMode })}><option value="town_country">Town and country (recommended)</option><option value="full_address" disabled={!value.formattedAddress}>Full address</option></select></label>
    <p className="residence-place-note">Address text is sent to Geoapify for search. Family names and profile records are not sent. Full address display is opt-in; family map coordinates stay approximate.</p>
  </div>
}

export function ResidenceMapPreview({ value, onCoordinateSelect, className = '' }: { value: ResidenceDraft; onCoordinateSelect: (latitude: number, longitude: number) => void; className?: string }) {
  const latitude = Number(value.latitude), longitude = Number(value.longitude)
  const marker = value.latitude && value.longitude && Number.isFinite(latitude) && Number.isFinite(longitude) && (latitude !== 0 || longitude !== 0) ? { lat: latitude, lng: longitude } : null
  return <InteractiveFamilyMap groups={[]} pickerMarker={marker} pickerZoom={value.mapZoom} onCoordinateSelect={onCoordinateSelect} className={className} />
}
