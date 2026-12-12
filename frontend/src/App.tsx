import { PencilSimple } from '@phosphor-icons/react'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckpointDetail } from './components/CheckpointDetail'
import { Recommendation } from './components/Recommendation'
import { RouteCard } from './components/RouteCard'
import { EmptyState, ErrorState, LoadingState, Legend } from './components/States'
import { MAX_HOUR, Timeline } from './components/Timeline'
import { TripForm } from './components/TripForm'
import { DEFAULT_DRAFT, type TripDraft } from './lib/draft'
import { useMediaQuery } from './hooks/useMediaQuery'
import { ApiError, fetchHeatmap, planTrip } from './lib/api'
import { formatClock, formatNumber, localZone, nextHour, toLocalInput } from './lib/format'
import { truckAt } from './lib/track'
import { tripFromQuery, tripToQuery } from './lib/url'
import { MapView } from './map/MapView'
import type { HeatLayer, HeatmapResponse, PlanResponse, TripRequest } from './types'

type Status = 'idle' | 'loading' | 'success' | 'error'
const EASE = [0.22, 1, 0.36, 1] as const

function floorHourMs(iso: string): number {
  const d = new Date(iso)
  d.setUTCMinutes(0, 0, 0)
  return d.getTime()
}

function draftFromRequest(t: TripRequest): TripDraft {
  const dep = new Date(t.departure)
  return {
    origin: t.origin,
    destination: t.destination,
    departureLocal: toLocalInput(dep.getTime() < Date.now() ? nextHour() : dep),
    loadLbs: t.load_lbs,
    interval: t.interval_miles,
    hos: t.hos,
  }
}

const initialLink = tripFromQuery(window.location.search)

export default function App() {
  const isMobile = useMediaQuery('(max-width: 900px)')
  const [draft, setDraft] = useState<TripDraft>(() => (initialLink ? draftFromRequest(initialLink) : DEFAULT_DRAFT))
  const [status, setStatus] = useState<Status>('idle')
  const [plan, setPlan] = useState<PlanResponse | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [lastRequest, setLastRequest] = useState<TripRequest | null>(null)
  const [editing, setEditing] = useState(true)

  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null)
  const [selectedCp, setSelectedCp] = useState<number | null>(null)
  const [focus, setFocus] = useState<{ index: number; nonce: number } | null>(null)

  const [heat, setHeat] = useState<HeatmapResponse | null>(null)
  const [heatStatus, setHeatStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [heatLayer, setHeatLayer] = useState<HeatLayer>('risk')
  const [heatVisible, setHeatVisible] = useState(true)
  const [hour, setHour] = useState(0)
  const [playing, setPlaying] = useState(false)

  const scrollRef = useRef<HTMLDivElement>(null)
  const planAbort = useRef<AbortController | null>(null)
  const heatAbort = useRef<AbortController | null>(null)

  const submit = useCallback(async (req: TripRequest) => {
    planAbort.current?.abort()
    heatAbort.current?.abort()
    const ctrl = new AbortController()
    planAbort.current = ctrl
    setLastRequest(req)
    setStatus('loading')
    setError(null)
    setPlaying(false)
    setSelectedCp(null)
    try {
      const result = await planTrip(req, ctrl.signal)
      setPlan(result)
      setSelectedRouteId(result.recommendation.route_id)
      setHour(0)
      setStatus('success')
      setEditing(false)
      scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
      window.history.replaceState(null, '', tripToQuery(req))

      const hctrl = new AbortController()
      heatAbort.current = hctrl
      setHeat(null)
      setHeatStatus('loading')
      fetchHeatmap(result.routes, result.departure, result.load_lbs, hctrl.signal)
        .then((h) => {
          setHeat(h)
          setHeatStatus('ready')
        })
        .catch((err: Error) => {
          if (err.name !== 'AbortError') setHeatStatus('error')
        })
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      setError(err instanceof ApiError ? err : new ApiError(String(err), 0))
      setStatus('error')
      setEditing(true)
    }
  }, [])

  // Shared links plan immediately.
  useEffect(() => {
    if (!initialLink) return
    const dep = Date.parse(initialLink.departure) < Date.now() ? nextHour().toISOString() : initialLink.departure
    // Starting a network request is the external sync this effect exists for.
    // oxlint-disable-next-line react/set-state-in-effect
    void submit({ ...initialLink, departure: dep })
  }, [submit])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedCp(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const selectedRoute = plan?.routes.find((r) => r.id === selectedRouteId)
  const [openedAt] = useState(() => floorHourMs(new Date().toISOString()))
  const baseTimeMs = heat ? Date.parse(heat.base_time) : plan ? floorHourMs(plan.departure) : openedAt

  const onSelectRoute = useCallback((id: string) => {
    setSelectedRouteId(id)
    setSelectedCp(null)
  }, [])
  const onCheckpoint = useCallback((index: number | null) => {
    setSelectedCp(index)
    if (index !== null) setFocus({ index, nonce: Date.now() })
  }, [])

  const tripWindow = useMemo<[number, number] | null>(() => {
    if (!plan || !selectedRoute) return null
    const start = (Date.parse(plan.departure) - baseTimeMs) / 3600_000
    return [start, Math.min(MAX_HOUR, start + selectedRoute.elapsed_s / 3600)]
  }, [plan, selectedRoute, baseTimeMs])

  const truckStatus = useMemo(() => {
    if (!plan || !selectedRoute) return null
    const elapsed = (baseTimeMs + hour * 3600_000 - Date.parse(plan.departure)) / 1000
    const state = truckAt(selectedRoute.track, elapsed)
    if (state.phase === 'before') return `${selectedRoute.name} departs ${formatClock(plan.departure)}`
    if (state.phase === 'arrived') return `Arrived ${formatClock(selectedRoute.arrival)}`
    const passed = [...selectedRoute.checkpoints].reverse().find((c) => c.elapsed_s <= elapsed)
    const where = passed ? `past mile ${Math.round(passed.mile)}` : 'leaving origin'
    return state.phase === 'stopped' ? `HOS stop · ${where}` : `Driving · ${where}`
  }, [plan, selectedRoute, hour, baseTimeMs])

  const padding = useMemo(
    () =>
      isMobile
        ? { top: 40, left: 30, right: 30, bottom: Math.round(window.innerHeight * 0.48) + 120 }
        : { top: 60, left: 420 + 48, right: 80, bottom: 190 },
    [isMobile],
  )

  const cp = selectedRoute && selectedCp !== null ? selectedRoute.checkpoints[selectedCp] : null

  return (
    <MotionConfig reducedMotion="user">
      <div className="app">
        <a className="skip-link" href="#panel">
          Skip to trip planner
        </a>
        <MapView
          plan={plan}
          selectedRouteId={selectedRouteId}
          onSelectRoute={onSelectRoute}
          selectedCheckpoint={selectedCp}
          onSelectCheckpoint={onCheckpoint}
          focus={focus}
          heat={heat}
          heatLayer={heatLayer}
          heatVisible={heatVisible}
          hour={hour}
          baseTimeMs={baseTimeMs}
          padding={padding}
        />

        <motion.aside
          id="panel"
          className="panel"
          aria-label="Trip planner"
          initial={{ opacity: 0, x: isMobile ? 0 : -20, y: isMobile ? 30 : 0 }}
          animate={{ opacity: 1, x: 0, y: 0 }}
          transition={{ duration: 0.5, ease: EASE }}
        >
          <header className="panel__header">
            <div className="brand">
              <svg className="brand__mark" viewBox="0 0 32 32" aria-hidden="true">
                <rect width="32" height="32" rx="8" fill="#141d31" />
                <path d="M7 23c4-1 6-4 8-8s5-7 10-8" fill="none" stroke="#3b82f6" strokeWidth="3" strokeLinecap="round" />
                <circle cx="7" cy="23" r="2.6" fill="#f59e0b" />
                <circle cx="25" cy="7" r="2.6" fill="#22c55e" />
              </svg>
              <div>
                <h1 className="brand__name" style={{ margin: 0 }}>
                  Clearway
                </h1>
                <div className="brand__tag">Weather-aware truck routing</div>
              </div>
            </div>
          </header>

          <AnimatePresence initial={false} mode="popLayout">
            {!editing && plan && lastRequest && (
              <motion.div
                key="summary"
                className="trip-summary"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8, transition: { duration: 0.12 } }}
              >
                <div className="trip-summary__route">
                  <div className="trip-summary__places" title={`${plan.origin.label} → ${plan.destination.label}`}>
                    {plan.origin.label.split(',')[0]} → {plan.destination.label.split(',')[0]}
                  </div>
                  <div className="trip-summary__meta">
                    {formatClock(plan.departure)} · {formatNumber(plan.load_lbs)} lb · every {plan.interval_miles} mi
                    {plan.hos_enabled ? ' · HOS' : ''}
                  </div>
                </div>
                <button type="button" className="btn btn--ghost" style={{ height: 36 }} onClick={() => setEditing(true)}>
                  <PencilSimple size={14} /> Edit
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="panel__scroll" ref={scrollRef}>
            <AnimatePresence initial={false}>
              {editing && (
                <motion.div
                  key="form"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0, transition: { duration: 0.2 } }}
                  transition={{ duration: 0.3, ease: EASE }}
                  style={{ overflow: 'hidden' }}
                >
                  <div className="section">
                    <TripForm
                      draft={draft}
                      onDraftChange={setDraft}
                      onSubmit={submit}
                      loading={status === 'loading'}
                      fieldErrors={error?.fields ?? {}}
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="section" aria-live="polite">
              <AnimatePresence mode="wait" initial={false}>
                {status === 'loading' && (
                  <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <LoadingState />
                  </motion.div>
                )}
                {status === 'error' && error && (
                  <motion.div key="error" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <ErrorState message={error.message} onRetry={() => lastRequest && submit(lastRequest)} />
                  </motion.div>
                )}
                {status === 'idle' && (
                  <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <h2 className="section__title">How it works</h2>
                    <EmptyState />
                  </motion.div>
                )}
                {status === 'success' && plan && (
                  <motion.div
                    key={`plan-${plan.departure}-${plan.routes.map((r) => r.distance_mi).join()}`}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    style={{ display: 'grid', gap: 14 }}
                  >
                    <Recommendation plan={plan} />
                    <h2 className="section__title" style={{ margin: '4px 0 0' }}>
                      {plan.routes.length} routes compared
                      <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 400 }}>times in {localZone()}</span>
                    </h2>
                    <div className="routes">
                      {[...plan.routes]
                        .sort((a, b) => a.rank - b.rank)
                        .map((route, i) => (
                          <RouteCard
                            key={route.id}
                            index={i}
                            route={route}
                            recommended={route.id === plan.recommendation.route_id}
                            selected={route.id === selectedRouteId}
                            selectedCheckpoint={route.id === selectedRouteId ? selectedCp : null}
                            onSelect={onSelectRoute}
                            onCheckpoint={onCheckpoint}
                          />
                        ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </motion.aside>

        {!isMobile && <Legend />}

        <AnimatePresence>
          {cp && selectedRoute && (
            <CheckpointDetail
              key="detail"
              checkpoint={cp}
              count={selectedRoute.checkpoints.length}
              onClose={() => setSelectedCp(null)}
              onStep={(d) => onCheckpoint(Math.max(0, Math.min(selectedRoute.checkpoints.length - 1, cp.index + d)))}
            />
          )}
        </AnimatePresence>

        <Timeline
          baseTimeMs={baseTimeMs}
          hour={hour}
          onHour={setHour}
          playing={playing}
          onPlaying={setPlaying}
          layer={heatLayer}
          onLayer={setHeatLayer}
          heatVisible={heatVisible}
          onHeatVisible={setHeatVisible}
          heatStatus={heatStatus}
          tripWindow={tripWindow}
          truckStatus={truckStatus}
          disabled={!plan}
        />
      </div>
    </MotionConfig>
  )
}
