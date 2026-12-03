import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { emptyResidenceDraft, ResidenceLocationPicker, ResidenceMapPreview, type ResidenceDraft } from '../components/ResidenceLocationPicker'

type Place = { id: string; label: string; region: string | null; country: string | null; latitude: number | null; longitude: number | null; sensitivity: string; moderation_status: string; location_kind: string; address_display_mode: 'town_country' | 'full_address'; display_address: string | null; privateAddress?: Pick<ResidenceDraft, 'addressLine1'|'addressLine2'|'street'|'houseNumber'|'postcode'|'formattedAddress'|'latitude'|'longitude'> }
type Person = { id: string; given_names: string; surname: string; living_status: string; residence_location_id: string | null; birth_location_id: string | null; death_location_id: string | null }
type PlaceForm = ResidenceDraft & { sensitivity: 'sensitive' | 'general'; moderation_status: 'approved' | 'pending' }
const emptyForm: PlaceForm = { ...emptyResidenceDraft, sensitivity: 'sensitive', moderation_status: 'approved' }
const fullName = (person: Person) => `${person.given_names} ${person.surname}`.trim() || 'Name not recorded'

export function FamilyLocations() {
  const { client, membership, user } = useAuth()
  const [places, setPlaces] = useState<Place[]>([])
  const [people, setPeople] = useState<Person[]>([])
  const [form, setForm] = useState<PlaceForm>(emptyForm)
  const [selectedPeople, setSelectedPeople] = useState<string[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [reusePlaceId, setReusePlaceId] = useState('')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!client || !membership?.family_id) return
    const [placeResult, personResult, privateResult] = await Promise.all([
      client.from('family_locations').select('id,label,region,country,latitude,longitude,sensitivity,moderation_status,location_kind,address_display_mode,display_address').eq('family_id', membership.family_id).eq('location_kind', 'residence').order('label'),
      client.from('family_members').select('id,given_names,surname,living_status,residence_location_id,birth_location_id,death_location_id').eq('family_id', membership.family_id).order('surname').order('given_names'),
      client.from('family_location_private_details').select('location_id,formatted_address,address_line1,address_line2,street,house_number,postcode,exact_latitude,exact_longitude').eq('family_id', membership.family_id),
    ])
    if (placeResult.error || personResult.error || privateResult.error) { setError('Locations could not be loaded. Confirm this session has administrator access and the local address migration is applied.'); return }
    const detailsByLocation = new Map((privateResult.data ?? []).map((detail) => [detail.location_id, detail]))
    setPlaces(((placeResult.data ?? []) as Place[]).map(place => {
      const detail = detailsByLocation.get(place.id)
      return { ...place, address_display_mode: place.address_display_mode ?? 'town_country', privateAddress: detail ? { addressLine1: detail.address_line1 ?? '', addressLine2: detail.address_line2 ?? '', street: detail.street ?? '', houseNumber: detail.house_number ?? '', postcode: detail.postcode ?? '', formattedAddress: detail.formatted_address, latitude: String(detail.exact_latitude), longitude: String(detail.exact_longitude) } : undefined }
    }))
    setPeople((personResult.data ?? []) as Person[])
    setError('')
  }, [client, membership?.family_id])
  useEffect(() => { void load() }, [load])

  const candidates = useMemo(() => people.filter(person => fullName(person).toLocaleLowerCase().includes(search.toLocaleLowerCase())), [people, search])
  const resetForm = () => { setEditing(null); setReusePlaceId(''); setForm(emptyForm); setSelectedPeople([]) }
  const editPlace = (place: Place) => {
    setEditing(place.id)
    setReusePlaceId(place.id)
    setForm({ ...emptyResidenceDraft, label: place.label, region: place.region ?? '', country: place.country ?? '', latitude: place.privateAddress?.latitude ?? (place.latitude === null ? '' : String(place.latitude)), longitude: place.privateAddress?.longitude ?? (place.longitude === null ? '' : String(place.longitude)), addressLine1: place.privateAddress?.addressLine1 ?? '', addressLine2: place.privateAddress?.addressLine2 ?? '', street: place.privateAddress?.street ?? '', houseNumber: place.privateAddress?.houseNumber ?? '', postcode: place.privateAddress?.postcode ?? '', formattedAddress: place.privateAddress?.formattedAddress ?? place.display_address ?? '', addressDisplayMode: place.address_display_mode ?? 'town_country', mapZoom: place.privateAddress ? 16 : 10, sensitivity: place.sensitivity === 'general' ? 'general' : 'sensitive', moderation_status: place.moderation_status === 'approved' ? 'approved' : 'pending' })
    setSelectedPeople(people.filter(person => person.residence_location_id === place.id).map(person => person.id))
    setMessage('')
  }
  const confirmCoordinates = useCallback((lat: number, lng: number) => {
    setForm(current => ({ ...current, latitude: lat.toFixed(6), longitude: lng.toFixed(6) }))
  }, [])

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (!client || !membership?.family_id) return
    const latitude = Number(form.latitude), longitude = Number(form.longitude)
    if (!form.label.trim() || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || (latitude === 0 && longitude === 0)) { setError('Choose a town or city suggestion to set its approximate position, or adjust the marker to a valid location.'); return }
    if (form.addressDisplayMode === 'full_address' && !form.formattedAddress.trim()) { setError('Select a full Geoapify address before choosing full-address visibility.'); return }
    setBusy(true); setError(''); setMessage('')
    const publicPrecision = form.mapZoom >= 14 ? 1 : 2
    const row = { family_id: membership.family_id, label: form.label.trim(), region: form.region.trim() || null, country: form.country.trim() || null, latitude: Number(latitude.toFixed(publicPrecision)), longitude: Number(longitude.toFixed(publicPrecision)), sensitivity: form.sensitivity, moderation_status: form.moderation_status, location_kind: 'residence', address_display_mode: form.addressDisplayMode, display_address: form.addressDisplayMode === 'full_address' ? form.formattedAddress.trim() : null }
    let locationId = editing || reusePlaceId
    let createdLocation = false
    if (editing) {
      const { data: updated, error: updateError } = await client.from('family_locations').update(row).eq('id', editing).eq('family_id', membership.family_id).select('id').maybeSingle()
      if (updateError || !updated) { setError('The residence could not be updated.'); setBusy(false); return }
    } else if (!reusePlaceId) {
      const { data, error: insertError } = await client.from('family_locations').insert(row).select('id').single()
      if (insertError || !data) { setError('The residence could not be created.'); setBusy(false); return }
      locationId = data.id; createdLocation = true
    }
    if (!locationId) { setError('Select a suggested town or city, or choose an existing residence.'); setBusy(false); return }
    if (editing || createdLocation) {
      if (form.formattedAddress.trim()) {
        const { error: addressError } = await client.from('family_location_private_details').upsert({ family_id: membership.family_id, location_id: locationId, formatted_address: form.formattedAddress.trim(), address_line1: form.addressLine1 || null, address_line2: form.addressLine2 || null, street: form.street || null, house_number: form.houseNumber || null, postcode: form.postcode || null, exact_latitude: latitude, exact_longitude: longitude, updated_by: user?.id ?? null }, { onConflict: 'family_id,location_id' })
        if (addressError) {
          if (createdLocation) await client.from('family_locations').delete().eq('family_id', membership.family_id).eq('id', locationId)
          setError('The private address details could not be saved. Check the local address migration and try again.'); setBusy(false); await load(); return
        }
      } else {
        const { error: clearAddressError } = await client.from('family_location_private_details').delete().eq('family_id', membership.family_id).eq('location_id', locationId)
        if (clearAddressError) { setError('The old private address could not be cleared. The residence was not fully updated.'); setBusy(false); await load(); return }
      }
    }
    const formerResidents = people.filter(person => person.residence_location_id === locationId && !selectedPeople.includes(person.id)).map(person => person.id)
    if (formerResidents.length) {
      const { error: clearError } = await client.from('family_members').update({ residence_location_id: null }).eq('family_id', membership.family_id).in('id', formerResidents)
      if (clearError) { setError('Location saved, but removed resident assignments could not be cleared. Review and retry.'); setBusy(false); await load(); return }
    }
    if (selectedPeople.length) {
      const { error: assignError } = await client.from('family_members').update({ residence_location_id: locationId }).eq('family_id', membership.family_id).in('id', selectedPeople)
      if (assignError) { setError('Location saved, but one or more family member assignments could not be updated. Review and retry.'); setBusy(false); await load(); return }
    }
    setBusy(false); setMessage('Residence and family member assignments saved.'); resetForm(); await load()
  }

  async function removeResidence(place: Place) {
    if (!client || !membership?.family_id || busy) return
    if (!window.confirm(`Remove ${place.label} from Family Locations? Assigned family members will have their residence cleared. Historical events and birth/death location links are preserved.`)) return
    setBusy(true); setError(''); setMessage('')
    const familyId = membership.family_id
    const [{ count: eventCount, error: eventCheckError }, { data: otherRefs, error: memberCheckError }, { data: mediaRefs, error: mediaCheckError }, { data: tagRefs, error: tagCheckError }] = await Promise.all([
      client.from('family_events').select('id', { count: 'exact', head: true }).eq('family_id', familyId).eq('location_id', place.id),
      client.from('family_members').select('id').eq('family_id', familyId).or(`birth_location_id.eq.${place.id},death_location_id.eq.${place.id}`),
      client.from('family_media_references').select('id').eq('family_id', familyId).eq('location_id', place.id),
      client.from('family_media_tag_reviews').select('id').eq('family_id', familyId).eq('matched_location_id', place.id),
    ])
    if (eventCheckError || memberCheckError || mediaCheckError || tagCheckError) { setError('Location references could not be checked; nothing was removed.'); setBusy(false); return }
    if ((eventCount ?? 0) > 0 || (otherRefs ?? []).length > 0 || (mediaRefs ?? []).length > 0 || (tagRefs ?? []).length > 0) { setError('This location is also linked to a historical event, birth/death place, media item, or reviewed Finder tag. Remove or update those links first to preserve the history.'); setBusy(false); return }
    const residentIds = people.filter(person => person.residence_location_id === place.id).map(person => person.id)
    if (residentIds.length) {
      const { error: clearError } = await client.from('family_members').update({ residence_location_id: null }).eq('family_id', familyId).in('id', residentIds)
      if (clearError) { setError('Residence assignments could not be cleared; no location was removed.'); setBusy(false); return }
    }
    const { error: deleteError } = await client.from('family_locations').delete().eq('family_id', familyId).eq('id', place.id)
    if (deleteError) {
      if (residentIds.length) await client.from('family_members').update({ residence_location_id: place.id }).eq('family_id', familyId).in('id', residentIds)
      setError('The residence could not be removed. Existing assignments were restored where possible.'); setBusy(false); await load(); return
    }
    if (editing === place.id) resetForm()
    setBusy(false); setMessage('Residence removed and assigned profiles cleared.'); await load()
  }

  return <div className="family-location-admin">
    <div className="family-location-admin-intro"><p>Search a full worldwide address or a place name to assign current or last-known residence. Birth and death places remain separate and are never copied here.</p><p>Exact address details are administrator-only. Family Map coordinates are approximate, and family members see town and country unless you explicitly choose full-address display. New locations default to sensitive visibility; existing privacy controls remain in force.</p></div>
    {error && <p className="admin-error" role="alert">{error}</p>}{message && <p className="admin-success" role="status">{message}</p>}
    <div className="family-location-admin-layout">
      <form className="admin-form family-location-editor" onSubmit={save}>
        <h3>{editing ? 'Edit family residence' : 'Add family residence'}</h3>
        <p className="admin-hint">A selected person’s previous residence assignment will be replaced.</p>
        <ResidenceLocationPicker id="admin-residence-town" value={form} onChange={next => { setForm(current => ({ ...current, ...next })); if (!editing) setReusePlaceId('') }} existing={(editing ? places.filter(place => place.id === editing) : places).map(place => ({ ...emptyResidenceDraft, ...place.privateAddress, id: place.id, label: place.label, region: place.region ?? '', country: place.country ?? '', latitude: place.privateAddress?.latitude ?? (place.latitude === null ? '' : String(place.latitude)), longitude: place.privateAddress?.longitude ?? (place.longitude === null ? '' : String(place.longitude)), formattedAddress: place.privateAddress?.formattedAddress ?? place.display_address ?? '', addressDisplayMode: place.address_display_mode, sensitivity: place.sensitivity, moderation_status: place.moderation_status }))} selectedExistingId={reusePlaceId} onExistingSelect={setReusePlaceId} lockSelectedExistingDetails={Boolean(reusePlaceId && !editing)} />
        <fieldset><legend>Visibility and approval</legend><label>Family map visibility<select value={form.sensitivity} onChange={event => setForm({ ...form, sensitivity: event.target.value as PlaceForm['sensitivity'] })}><option value="sensitive">Administrator only (recommended)</option><option value="general">Share with eligible family members</option></select></label><label>Map marker<select value={form.moderation_status} onChange={event => setForm({ ...form, moderation_status: event.target.value as PlaceForm['moderation_status'] })}><option value="approved">Approved</option><option value="pending">Pending confirmation</option></select></label></fieldset>
        <p className="family-location-coordinate">Administrator map position: {form.latitude || '—'}, {form.longitude || '—'} <small>Address suggestions set the marker automatically; you can refine its exact position on the map. Family map coordinates remain approximate.</small></p>
        <label className="family-location-search">Find family members<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search names" /></label>
        <div className="family-location-people" role="group" aria-label="Assign family members to this residence">{candidates.map(person => <label key={person.id}><input type="checkbox" checked={selectedPeople.includes(person.id)} onChange={event => setSelectedPeople(current => event.target.checked ? [...current, person.id] : current.filter(id => id !== person.id))} /><span>{fullName(person)}<small>{person.living_status === 'living' ? 'Current residence' : person.living_status === 'deceased' ? 'Last known residence' : 'Living status unknown'}</small></span></label>)}{!candidates.length && <p className="admin-empty">No matching family members.</p>}</div>
        <div className="family-location-form-actions"><button className="admin-primary" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save location' : 'Create location'}</button>{editing && <button type="button" className="admin-quiet-action" onClick={resetForm}>Cancel</button>}</div>
      </form>
      <div className="family-location-confirm"><h3>Preview approximate position</h3><div className="family-location-map"><ResidenceMapPreview value={form} onCoordinateSelect={confirmCoordinates} className="family-location-picker-map" /></div><p>Suggestions centre the marker automatically. You can adjust it on the map; coordinates are rounded to town/city precision. Map tiles go to OpenStreetMap, while only the typed address query is sent to Geoapify for suggestions.</p></div>
    </div>
    <section className="family-location-list"><header><div><p className="eyebrow">Existing assignments</p><h3>Family residences</h3></div><button type="button" className="admin-quiet-action" onClick={resetForm}>Add location</button></header>{places.length ? places.map(place => { const residents = people.filter(person => person.residence_location_id === place.id); return <article key={place.id}><span className="record-monogram">⌖</span><div><strong>{place.privateAddress?.formattedAddress || place.label}</strong><small>{[place.region, place.country, place.privateAddress?.postcode].filter(Boolean).join(', ') || 'Address details not recorded'} · {place.sensitivity === 'general' ? 'Family shared' : 'Administrator only'} · {place.address_display_mode === 'full_address' ? 'Full address display' : 'Town and country display'} · {place.moderation_status}</small><small>{residents.length ? residents.map(fullName).join(' · ') : 'No family members assigned'}</small></div><button type="button" className="admin-quiet-action" onClick={() => editPlace(place)}>Edit</button><button type="button" className="admin-quiet-action residence-delete" disabled={busy} onClick={() => void removeResidence(place)}>Remove</button></article> }) : <p className="admin-empty">No residence locations have been recorded.</p>}</section>
  </div>
}
