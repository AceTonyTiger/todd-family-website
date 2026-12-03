import { useEffect, useRef } from 'react'
import L, { type Map as LeafletMap, type Marker as LeafletMarker } from 'leaflet'
import { MarkerClusterGroup, type MarkerCluster } from 'leaflet.markercluster'
import 'leaflet/dist/leaflet.css'
import 'leaflet.markercluster'
import 'leaflet.markercluster/dist/MarkerCluster.Default.css'
import type { FamilyMapGroup } from '../lib/familyMap'

export type MapFocus = { lat: number; lng: number; token: number }

type Props = {
  groups: FamilyMapGroup[]
  focus?: MapFocus | null
  resetToken?: number
  onGroupSelect?: (group: FamilyMapGroup) => void
  onPersonSelect?: (personId: string) => void
  pickerMarker?: { lat: number; lng: number } | null
  pickerZoom?: number
  onCoordinateSelect?: (lat: number, lng: number) => void
  onReady?: () => void
  onTileStatus?: (status: 'ready' | 'error') => void
  storageKey?: string
  className?: string
}

type ClusterLayer = MarkerClusterGroup

const defaultCenter: L.LatLngExpression = [55.7, -3.4]

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)
}

function peopleIcon(group: FamilyMapGroup) {
  const people = group.people
  const single = people.length === 1 ? people[0] : null
  const name = single ? `${single.given_names} ${single.surname}`.trim() || 'Name not recorded' : `${people.length} family members · ${group.location.label}`
  const status = single?.living_status ?? group.kind
  const photo = single?.photo
  const initials = single ? `${single.given_names.trim()[0] ?? ''}${single.surname.trim()[0] ?? ''}`.toLocaleUpperCase() || '?' : `${people.length}`
  const avatar = photo
    ? `<img class="family-map-pin-photo" src="${escapeHtml(photo)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : `<span class="family-map-pin-initials">${escapeHtml(initials)}</span>`
  const groupFaces = !single ? `<span class="family-map-group-count">${people.length}</span>` : ''
  const html = `<span class="family-map-pin status-${escapeHtml(status)}" role="img" aria-label="${escapeHtml(name)}" data-map-location-label="${escapeHtml(group.location.label.toLocaleLowerCase())}" data-latitude="${group.location.latitude}" data-longitude="${group.location.longitude}"><span class="family-map-pin-face">${avatar}${groupFaces}</span><span class="family-map-pin-name">${escapeHtml(name)}</span></span>`
  return L.divIcon({ className: 'family-map-leaflet-icon', html, iconSize: single ? [140, 74] : [160, 80], iconAnchor: single ? [70, 38] : [80, 41], tooltipAnchor: [0, -34] })
}

function clusterIcon(cluster: MarkerCluster) {
  const locations = cluster.getChildCount()
  const html = `<span class="family-map-cluster" aria-label="${locations} nearby family locations"><strong>${locations}</strong><small>${locations === 1 ? 'place' : 'places'}</small></span>`
  return L.divIcon({ className: 'family-map-cluster-icon', html, iconSize: [52, 52] })
}

function readView(key?: string): { center: [number, number]; zoom: number } | null {
  if (!key) return null
  try {
    const value = JSON.parse(window.sessionStorage.getItem(key) ?? 'null') as { center?: unknown; zoom?: unknown } | null
    if (Array.isArray(value?.center) && value.center.length === 2 && value.center.every(Number.isFinite) && typeof value.zoom === 'number' && Number.isFinite(value.zoom)) {
      return { center: value.center as [number, number], zoom: value.zoom }
    }
  } catch { /* Ignore unavailable or invalid tab state. */ }
  return null
}

export function InteractiveFamilyMap({ groups, focus, resetToken = 0, onGroupSelect, onPersonSelect, pickerMarker, pickerZoom = 8, onCoordinateSelect, onReady, onTileStatus, storageKey, className = '' }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<LeafletMap | null>(null)
  const clusterRef = useRef<ClusterLayer | null>(null)
  const markerRef = useRef<LeafletMarker | null>(null)
  const pickerPositionRef = useRef<string | null>(null)
  const latest = useRef({ onGroupSelect, onPersonSelect, onCoordinateSelect, onTileStatus, groups })
  latest.current = { onGroupSelect, onPersonSelect, onCoordinateSelect, onTileStatus, groups }
  const fitted = useRef(false)
  const focusToken = useRef<number | null>(null)
  const resetSeen = useRef(resetToken)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const saved = readView(storageKey)
    const map = L.map(host, {
      center: saved?.center ?? defaultCenter,
      zoom: saved?.zoom ?? 4,
      minZoom: 2,
      maxZoom: 18,
      zoomControl: false,
      scrollWheelZoom: true,
      wheelPxPerZoomLevel: 140,
      wheelDebounceTime: 45,
      zoomAnimation: true,
      fadeAnimation: true,
      markerZoomAnimation: true,
      worldCopyJump: true,
    })
    L.control.zoom({ position: 'topright' }).addTo(map)
    let viewportHadTileError = false
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>',
      crossOrigin: true,
      referrerPolicy: 'strict-origin-when-cross-origin',
      updateWhenIdle: true,
      keepBuffer: 2,
    })
    tiles.on('loading', () => { viewportHadTileError = false })
    tiles.on('tileerror', () => { viewportHadTileError = true; latest.current.onTileStatus?.('error') })
    tiles.on('load', () => { if (!viewportHadTileError) latest.current.onTileStatus?.('ready') })
    tiles.addTo(map)

    map.on('click', event => latest.current.onCoordinateSelect?.(Number(event.latlng.lat.toFixed(5)), Number(event.latlng.lng.toFixed(5))))
    const resizeObserver = new ResizeObserver(() => map.invalidateSize({ pan: false }))
    resizeObserver.observe(host)
    const reportViewport = () => {
      const center = map.getCenter()
      host.dataset.mapCenter = `${center.lat.toFixed(5)},${center.lng.toFixed(5)}`
      host.dataset.mapZoom = String(map.getZoom())
      host.dataset.mapMarkerCount = String(latest.current.groups.length)
    }
    map.on('moveend zoomend', reportViewport)
    reportViewport()

    mapRef.current = map
    onReady?.()
    const cluster = new MarkerClusterGroup({
      // The pin includes a readable name label wider than its portrait. Use a
      // radius close to half that label width so nearby names are clustered
      // instead of colliding while zoomed out.
      maxClusterRadius: 78,
      zoomToBoundsOnClick: true,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      removeOutsideVisibleBounds: true,
      animate: true,
      animateAddingMarkers: false,
      iconCreateFunction: clusterIcon,
    })
    clusterRef.current = cluster
    map.addLayer(cluster as unknown as L.Layer)

    return () => {
      try { if (storageKey) window.sessionStorage.setItem(storageKey, JSON.stringify({ center: [map.getCenter().lat, map.getCenter().lng], zoom: map.getZoom() })) } catch { /* Keep page navigation working if storage is unavailable. */ }
      resizeObserver.disconnect()
      map.off()
      map.remove()
      mapRef.current = null
      clusterRef.current = null
      markerRef.current = null
      // React StrictMode may immediately remount this Leaflet instance. Reset
      // the picker signature so the selected address is flown to and its
      // preview marker is recreated on the fresh map.
      pickerPositionRef.current = null
    }
  }, [storageKey])

  useEffect(() => {
    const map = mapRef.current
    const cluster = clusterRef.current
    if (!map || !cluster) return
    cluster.clearLayers()
    const host = hostRef.current
    if (host) host.dataset.mapMarkerCount = String(groups.length)
    markerRef.current?.remove()
    markerRef.current = null
    for (const group of groups) {
      const marker = L.marker([group.location.latitude!, group.location.longitude!], { icon: peopleIcon(group), keyboard: true, riseOnHover: true })
      marker.on('click', () => {
        if (group.people.length === 1) latest.current.onPersonSelect?.(group.people[0].id)
        else latest.current.onGroupSelect?.(group)
      })
      cluster.addLayer(marker)
    }
    if (!fitted.current && groups.length && !readView(storageKey)) {
      fitted.current = true
      map.fitBounds(L.latLngBounds(groups.map(group => [group.location.latitude!, group.location.longitude!])), { padding: [58, 58], maxZoom: groups.length === 1 ? 12 : 11, animate: false })
    }
  }, [groups, storageKey])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !focus || focusToken.current === focus.token) return
    focusToken.current = focus.token
    if (hostRef.current) hostRef.current.dataset.mapFocus = `${focus.lat.toFixed(5)},${focus.lng.toFixed(5)}`
    map.flyTo([focus.lat, focus.lng], Math.max(map.getZoom(), 10), { animate: true, duration: .65, easeLinearity: .28 })
  }, [focus])

  useEffect(() => {
    const map = mapRef.current
    if (!map || resetSeen.current === resetToken) return
    resetSeen.current = resetToken
    fitted.current = false
    if (groups.length) map.fitBounds(L.latLngBounds(groups.map(group => [group.location.latitude!, group.location.longitude!])), { padding: [58, 58], maxZoom: groups.length === 1 ? 12 : 11, animate: true, duration: .55 })
    else map.setView(defaultCenter, 4, { animate: true, duration: .55 })
  }, [resetToken, groups])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const nextPosition = pickerMarker && onCoordinateSelect ? `${pickerMarker.lat.toFixed(6)}:${pickerMarker.lng.toFixed(6)}:${pickerZoom}` : null
    if (pickerPositionRef.current === nextPosition) return
    pickerPositionRef.current = nextPosition
    markerRef.current?.remove(); markerRef.current = null
    if (pickerMarker && onCoordinateSelect) {
      const point = L.circleMarker([pickerMarker.lat, pickerMarker.lng], { radius: 8, color: '#ffffff', weight: 3, fillColor: '#23483e', fillOpacity: 1, bubblingMouseEvents: false, interactive: false }).addTo(map)
      markerRef.current = point as unknown as LeafletMarker
      map.flyTo([pickerMarker.lat, pickerMarker.lng], Math.min(18, Math.max(map.getZoom(), pickerZoom)), { animate: true, duration: .45 })
    }
  }, [pickerMarker?.lat, pickerMarker?.lng, pickerZoom, Boolean(onCoordinateSelect)])

  return <div ref={hostRef} className={`interactive-family-map ${className}`} role="application" aria-label="Interactive family location map" />
}
