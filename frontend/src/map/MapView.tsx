import * as maplibregl from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import type { FeatureCollection } from 'geojson'
import type { GeoJSONSource, Map as MLMap, PaddingOptions } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { formatClock } from '../lib/format'
import { RISK } from '../lib/risk'
import { truckAt } from '../lib/track'
import type { HeatLayer, HeatmapResponse, PlanResponse } from '../types'
import {
  BASEMAP_STYLE,
  HEAT_INTENSITY,
  checkpointFeatures,
  heatColor,
  heatFeatures,
  heatRadius,
  heatWeight,
  riskColor,
  routeFeatures,
  stopFeatures,
} from './style'

interface Props {
  plan: PlanResponse | null
  selectedRouteId: string | null
  onSelectRoute: (id: string) => void
  selectedCheckpoint: number | null
  onSelectCheckpoint: (index: number | null) => void
  focus: { index: number; nonce: number } | null
  heat: HeatmapResponse | null
  heatLayer: HeatLayer
  heatVisible: boolean
  /** Hours since the heatmap base time (fractional while animating). */
  hour: number
  /** Unix ms the slider's hour 0 refers to. */
  baseTimeMs: number
  padding: PaddingOptions
}

// Bundle MapLibre's web worker explicitly so it resolves in both dev and production builds.
maplibregl.setWorkerUrl(maplibreWorkerUrl)

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

function pinElement(kind: 'origin' | 'destination', label: string): HTMLElement {
  const el = document.createElement('div')
  el.className = `map-pin map-pin--${kind}`
  el.setAttribute('role', 'img')
  el.setAttribute('aria-label', `${kind === 'origin' ? 'Origin' : 'Destination'}: ${label}`)
  el.innerHTML = '<span class="map-pin__dot"></span>'
  return el
}

function badgeElement(id: string, recommended: boolean, onClick: () => void): HTMLElement {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = `route-badge${recommended ? ' route-badge--best' : ''}`
  el.textContent = id
  el.setAttribute('aria-label', `Select route ${id}${recommended ? ' (recommended)' : ''}`)
  el.addEventListener('click', (e) => {
    e.stopPropagation()
    onClick()
  })
  return el
}

function truckElement(): HTMLElement {
  const el = document.createElement('div')
  el.className = 'truck-marker'
  el.innerHTML =
    '<span class="truck-marker__pulse"></span><span class="truck-marker__body">' +
    '<svg viewBox="0 0 256 256" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M255.42 117l-14-35A15.93 15.93 0 0 0 226.58 72H192V64a8 8 0 0 0-8-8H32a16 16 0 0 0-16 16v112a16 16 0 0 0 16 16h17a32 32 0 0 0 62 0h50a32 32 0 0 0 62 0h17a16 16 0 0 0 16-16v-64a7.94 7.94 0 0 0-.58-3zM80 208a16 16 0 1 1 16-16 16 16 0 0 1-16 16zm112 0a16 16 0 1 1 16-16 16 16 0 0 1-16 16z"/></svg>' +
    '</span>'
  return el
}

function MapViewImpl(props: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MLMap | null>(null)
  const [ready, setReady] = useState(false)
  const markersRef = useRef<maplibregl.Marker[]>([])
  const truckRef = useRef<maplibregl.Marker | null>(null)
  const propsRef = useRef(props)
  useLayoutEffect(() => {
    propsRef.current = props
  })

  // ---- init once
  useEffect(() => {
    const map = new maplibregl.Map({
      container: containerRef.current!,
      style: BASEMAP_STYLE,
      center: [-96, 38.5],
      zoom: 3.6,
      attributionControl: { compact: true },
      fadeDuration: 150,
    })
    mapRef.current = map
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right')
    // The basemap style references a few POI sprites it doesn't ship; render them as blanks.
    map.setMissingStyleImageResolver((id) => {
      if (!map.hasImage(id)) map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) })
    })

    map.on('load', () => {
      const firstSymbol = map.getStyle().layers.find((l) => l.type === 'symbol')?.id
      map.addSource('heat', { type: 'geojson', data: EMPTY })
      map.addLayer(
        {
          id: 'heat',
          type: 'heatmap',
          source: 'heat',
          maxzoom: 11,
          paint: {
            'heatmap-color': heatColor,
            'heatmap-intensity': HEAT_INTENSITY,
            'heatmap-radius': 20,
            'heatmap-weight': 0,
            'heatmap-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.85, 10.5, 0],
            'heatmap-opacity-transition': { duration: 300 },
          },
        },
        firstSymbol,
      )

      map.addSource('routes', { type: 'geojson', data: EMPTY, tolerance: 0.3 })
      map.addLayer({
        id: 'routes-alt-casing',
        type: 'line',
        source: 'routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#0b1220', 'line-width': 6, 'line-opacity': 0.7 },
      })
      map.addLayer({
        id: 'routes-alt',
        type: 'line',
        source: 'routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': riskColor, 'line-width': 3, 'line-opacity': 0.4 },
      })
      map.addLayer({
        id: 'routes-sel-glow',
        type: 'line',
        source: 'routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': riskColor, 'line-width': 14, 'line-opacity': 0.18, 'line-blur': 6 },
      })
      map.addLayer({
        id: 'routes-sel-casing',
        type: 'line',
        source: 'routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#020617', 'line-width': 8.5 },
      })
      map.addLayer({
        id: 'routes-sel',
        type: 'line',
        source: 'routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': riskColor, 'line-width': 5 },
      })
      map.addLayer({
        id: 'routes-hit',
        type: 'line',
        source: 'routes',
        paint: { 'line-color': '#000', 'line-width': 18, 'line-opacity': 0 },
      })

      map.addSource('stops', { type: 'geojson', data: EMPTY })
      map.addLayer({
        id: 'stops',
        type: 'circle',
        source: 'stops',
        paint: {
          'circle-radius': 5,
          'circle-color': ['match', ['get', 'kind'], 'rest', '#60a5fa', '#94a3b8'],
          'circle-stroke-color': '#0b1220',
          'circle-stroke-width': 2,
        },
      })

      map.addSource('checkpoints', { type: 'geojson', data: EMPTY })
      map.addLayer({
        id: 'checkpoints',
        type: 'circle',
        source: 'checkpoints',
        paint: {
          'circle-radius': [
            'interpolate',
            ['linear'],
            ['zoom'],
            4,
            ['case', ['boolean', ['feature-state', 'selected'], false], 8, 3.5],
            8,
            ['case', ['boolean', ['feature-state', 'selected'], false], 10, 6],
          ],
          'circle-color': riskColor,
          'circle-stroke-color': [
            'case',
            ['boolean', ['feature-state', 'selected'], false],
            '#ffffff',
            '#0b1220',
          ],
          'circle-stroke-width': ['case', ['boolean', ['feature-state', 'selected'], false], 3, 1.5],
        },
      })

      const tooltip = new maplibregl.Popup({
        closeButton: false,
        closeOnClick: false,
        offset: 12,
        className: 'map-tooltip',
      })
      map.on('mousemove', 'checkpoints', (e) => {
        const f = e.features?.[0]
        if (!f) return
        map.getCanvas().style.cursor = 'pointer'
        const p = propsRef.current
        const route = p.plan?.routes.find((r) => r.id === p.selectedRouteId)
        const cp = route?.checkpoints[Number(f.properties.index)]
        if (!cp) return
        const meta = RISK[cp.risk.level]
        tooltip
          .setLngLat([cp.lon, cp.lat])
          .setHTML(
            `<div class="tt"><span class="tt__dot" style="background:${meta.color}"></span>` +
              `<strong>${escapeHtml(meta.label)}</strong> · mile ${cp.mile.toFixed(0)}` +
              `<div class="tt__sub">ETA ${escapeHtml(formatClock(cp.eta))}</div></div>`,
          )
          .addTo(map)
      })
      map.on('mouseleave', 'checkpoints', () => {
        map.getCanvas().style.cursor = ''
        tooltip.remove()
      })
      map.on('click', 'checkpoints', (e) => {
        const f = e.features?.[0]
        if (f) propsRef.current.onSelectCheckpoint(Number(f.properties.index))
      })
      map.on('mouseenter', 'routes-hit', () => (map.getCanvas().style.cursor = 'pointer'))
      map.on('mouseleave', 'routes-hit', () => (map.getCanvas().style.cursor = ''))
      map.on('click', 'routes-hit', (e) => {
        if (map.queryRenderedFeatures(e.point, { layers: ['checkpoints'] }).length) return
        const id = e.features?.[0]?.properties.route
        if (id && id !== propsRef.current.selectedRouteId) propsRef.current.onSelectRoute(String(id))
      })
      setReady(true)
    })

    return () => {
      markersRef.current.forEach((m) => m.remove())
      truckRef.current?.remove()
      map.remove()
      mapRef.current = null
    }
  }, [])

  const { plan, selectedRouteId, onSelectRoute } = props

  // ---- plan: route lines, pins, badges, fit bounds
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    ;(map.getSource('routes') as GeoJSONSource).setData(routeFeatures(plan))
    markersRef.current.forEach((m) => m.remove())
    markersRef.current = []
    if (!plan) return

    const add = (el: HTMLElement, lngLat: [number, number], anchor: maplibregl.PositionAnchor = 'center') =>
      markersRef.current.push(new maplibregl.Marker({ element: el, anchor }).setLngLat(lngLat).addTo(map))
    add(pinElement('origin', plan.origin.label), [plan.origin.lon, plan.origin.lat])
    add(pinElement('destination', plan.destination.label), [plan.destination.lon, plan.destination.lat])
    for (const route of plan.routes) {
      // Place each letter where routes diverge most: spread along 35–65% of the line.
      const frac = 0.35 + (0.3 * (route.id.charCodeAt(0) - 65)) / Math.max(1, plan.routes.length - 1)
      const at = route.geometry[Math.floor(route.geometry.length * frac)]
      add(badgeElement(route.id, route.id === plan.recommendation.route_id, () => onSelectRoute(route.id)), at)
    }

    const bounds = new maplibregl.LngLatBounds()
    plan.routes.forEach((r) => r.geometry.forEach((c) => bounds.extend(c)))
    map.fitBounds(bounds, {
      padding: propsRef.current.padding,
      duration: prefersReducedMotion() ? 0 : 1400,
      essential: false,
    })
  }, [plan, ready, onSelectRoute])

  // ---- selected route
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const sel = selectedRouteId ?? ''
    map.setFilter('routes-sel', ['==', ['get', 'route'], sel])
    map.setFilter('routes-sel-casing', ['==', ['get', 'route'], sel])
    map.setFilter('routes-sel-glow', ['==', ['get', 'route'], sel])
    map.setFilter('routes-alt', ['!=', ['get', 'route'], sel])
    map.setFilter('routes-alt-casing', ['!=', ['get', 'route'], sel])
    map.setFilter('routes-hit', ['!=', ['get', 'route'], sel])
    const route = plan?.routes.find((r) => r.id === selectedRouteId)
    ;(map.getSource('checkpoints') as GeoJSONSource).setData(checkpointFeatures(route))
    ;(map.getSource('stops') as GeoJSONSource).setData(stopFeatures(route))
    document.querySelectorAll<HTMLElement>('.route-badge').forEach((el) => {
      el.classList.toggle('route-badge--active', el.textContent === selectedRouteId)
    })
  }, [plan, selectedRouteId, ready])

  // ---- selected checkpoint highlight
  const { selectedCheckpoint } = props
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    map.removeFeatureState({ source: 'checkpoints' })
    if (selectedCheckpoint !== null) {
      map.setFeatureState({ source: 'checkpoints', id: selectedCheckpoint }, { selected: true })
    }
  }, [selectedCheckpoint, selectedRouteId, plan, ready])

  // ---- fly to a checkpoint picked from the list
  const { focus } = props
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready || !focus) return
    const route = propsRef.current.plan?.routes.find((r) => r.id === propsRef.current.selectedRouteId)
    const cp = route?.checkpoints[focus.index]
    if (!cp) return
    map.easeTo({
      center: [cp.lon, cp.lat],
      zoom: Math.max(map.getZoom(), 7),
      padding: propsRef.current.padding,
      duration: prefersReducedMotion() ? 0 : 900,
    })
  }, [focus, ready])

  // ---- heatmap data
  const { heat, heatLayer, heatVisible, hour, baseTimeMs } = props
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    ;(map.getSource('heat') as GeoJSONSource).setData(heat ? heatFeatures(heat) : EMPTY)
    if (heat) map.setPaintProperty('heat', 'heatmap-radius', heatRadius(heat.spacing_deg))
  }, [heat, ready])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    map.setLayoutProperty('heat', 'visibility', heatVisible ? 'visible' : 'none')
  }, [heatVisible, ready])

  // ---- heatmap frame (runs every animation frame during playback; kept cheap)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready || !heat) return
    map.setPaintProperty('heat', 'heatmap-weight', heatWeight(heatLayer, hour, heat.hours))
  }, [heat, heatLayer, hour, ready])

  // ---- truck position at the slider time
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const route = plan?.routes.find((r) => r.id === selectedRouteId)
    if (!route || !plan) {
      truckRef.current?.remove()
      truckRef.current = null
      return
    }
    const elapsed = (baseTimeMs + hour * 3600_000 - Date.parse(plan.departure)) / 1000
    const state = truckAt(route.track, elapsed)
    if (!truckRef.current) {
      truckRef.current = new maplibregl.Marker({ element: truckElement() }).setLngLat(state.position).addTo(map)
    }
    truckRef.current.setLngLat(state.position)
    const el = truckRef.current.getElement()
    el.dataset.phase = state.phase
  }, [plan, selectedRouteId, hour, baseTimeMs, ready])

  return <div ref={containerRef} className="map" aria-label="Route map" role="region" />
}

export const MapView = memo(MapViewImpl)
