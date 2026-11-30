import { apiFetch } from '../../../utils/api'

// ---------------------------------------------------------------------------
// Cache configuration
// Tracker TTL: 5 minutes — just a DB query, needs to pick up new campaigns quickly
//   (new draft saved via Mia chat must appear within one poll cycle)
// Actuals TTL: 23h — platform API calls, expensive; refreshed by nightly cron at 01:00 SAST
// Both layers: module-level Map (fast) + sessionStorage (survives page reload in same session)
// ---------------------------------------------------------------------------
const TRACKER_CACHE_TTL_MS = 5 * 60 * 1000
const ACTUALS_CACHE_TTL_MS = 23 * 60 * 60 * 1000

const SS_TRACKER_PREFIX = 'race_tracker_'
const SS_ACTUALS_PREFIX = 'race_actuals_'

interface CacheEntry<T> {
  data: T
  ts: number
}

const trackerCache = new Map<string, CacheEntry<CampaignTracker | null>>()
const actualsCache = new Map<string, CacheEntry<KPIActual[] | null>>()

// One-time migration: wipe any stale tracker keys left in sessionStorage from the old dual-layer scheme
try {
  const toRemove: string[] = []
  for (let i = 0; i < sessionStorage.length; i++) {
    const k = sessionStorage.key(i)
    if (k && k.startsWith(SS_TRACKER_PREFIX)) toRemove.push(k)
  }
  toRemove.forEach((k) => sessionStorage.removeItem(k))
} catch { /* ignore */ }

// ---------------------------------------------------------------------------
// sessionStorage helpers — silent on SSR / private-mode failures
// ---------------------------------------------------------------------------

function ssGet<T>(key: string): CacheEntry<T> | undefined {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return undefined
    return JSON.parse(raw) as CacheEntry<T>
  } catch {
    return undefined
  }
}

function ssSet<T>(key: string, entry: CacheEntry<T>): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(entry))
  } catch {
    // storage full or blocked — in-memory cache still works
  }
}

function ssClear(prefix: string): void {
  try {
    const keys: string[] = []
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i)
      if (k && k.startsWith(prefix)) keys.push(k)
    }
    keys.forEach((k) => sessionStorage.removeItem(k))
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Cache read/write with dual-layer (Map + sessionStorage)
// ---------------------------------------------------------------------------

function getTrackerEntry(key: string): CacheEntry<CampaignTracker | null> | undefined {
  return trackerCache.get(key)
}

function setTrackerEntry(key: string, entry: CacheEntry<CampaignTracker | null>): void {
  trackerCache.set(key, entry)
}

function getActualsEntry(key: string): CacheEntry<KPIActual[] | null> | undefined {
  const mem = actualsCache.get(key)
  if (mem) return mem
  const ss = ssGet<KPIActual[] | null>(SS_ACTUALS_PREFIX + key)
  if (ss) {
    actualsCache.set(key, ss) // re-populate in-memory from sessionStorage
    return ss
  }
  return undefined
}

function setActualsEntry(key: string, entry: CacheEntry<KPIActual[] | null>): void {
  actualsCache.set(key, entry)
  ssSet(SS_ACTUALS_PREFIX + key, entry)
}

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface CampaignKPI {
  kpi_id?: number
  kpi_name: string
  target_value: string | null
  target_numeric: number | null
  unit: string
  hubspot_list_name?: string | null
  // own counting dates and comparison dates (26 Nov 2026)
  count_from?: string | null
  count_to?: string | null
  compare_from?: string | null
  compare_to?: string | null
}

export interface CampaignPhase {
  phase_id: string
  phase_name: string
  sort_order: number
  status: 'completed' | 'active' | 'upcoming'
  kpis: CampaignKPI[]
}

export interface CampaignTracker {
  campaign_id: string
  campaign_name: string
  client_name: string
  status: string
  is_primary: boolean
  // 'v2' for a campaign made in the new campaign builder
  builder?: string | null
  start_date: string | null
  end_date: string | null
  current_phase: string | null
  phases: CampaignPhase[]
}

export interface KPIActual {
  kpi_name: string
  target_numeric: number | null
  target_value: string | null
  unit: string
  actual_value: number | null
  actual_label: string | null
  // Provenance (absent on entries cached before Sep 2026):
  // live = platform pipeline · snapshot = uploaded source doc · manual = human entry ·
  // none = no source wired — render "Not tracked", not a dash
  // pending = the server's instant answer had no saved number for this KPI yet; a background
  // refresh is fetching it (26 Nov 2026) and fetchPhaseActuals' onUpdate delivers it
  state?: 'live' | 'snapshot' | 'manual' | 'none' | 'pending'
  pending?: boolean
  as_of?: string | null
  source_label?: string | null
  scope_note?: string | null
  // Short chip text for scope_note ('all site', '4/11 posts'). Older cached rows
  // predate it — callers fall back to 'all site', which is what they always showed.
  scope_label?: string | null
  // Why a blank is blank ("No emails sent between 1 Oct and 30 Oct…"); only on rows with no value
  blank_reason?: string | null
  // A source is connected and read; there was just nothing in these dates (an email last sent before the campaign
  // started), so it isn't "Not tracked" (local test 5, 2 Nov)
  measured?: boolean
  // Blank or 0 only because the phase runs on a channel with nothing linked (no ads, no posts) (24 Nov): linking fixes it
  link_gap?: boolean
  // Movement over the last 7 days, from the recorded reading series. Absent when the
  // series doesn't reach back a week yet, or when the date picker is off the campaign's
  // own window (the displayed value then measures something the series doesn't).
  change?: number | null
  // Whether that beat the 7 days before it. Every bound KPI is cumulative since launch,
  // so the value always rises — this is the part that carries information.
  change_momentum?: 'up' | 'down' | 'flat' | null
  // The KPI's own counting dates and the dates it's compared with (26 Nov 2026, services/kpi_dates.py)
  kpi_id?: number | null
  kpi_dates?: { count_from: string | null; count_to: string | null; compare_from: string | null; compare_to: string | null } | null
  count_window?: [string, string] | null
  // the dates this number covers (campaign start to date), the span it's paced over (the campaign's), and the day a phase
  // that hasn't started begins (27 Nov 2026)
  window?: [string, string] | null
  pace_window?: [string, string] | null
  starts_on?: string | null
  window_share?: number | null // how much of count_window has passed: pace reads this
  per_day?: number | null
  compare?: { from: string; to: string; value: number | null; label: string | null; per_day: number | null; reason: string | null } | null
}

// ---------------------------------------------------------------------------
// Fetch functions
// ---------------------------------------------------------------------------

export const fetchCampaignTracker = async (
  sessionId: string,
  tenantId: string,
  campaignId?: string | null
): Promise<CampaignTracker | null> => {
  const key = campaignId ? `${tenantId}:${campaignId}` : tenantId
  const cached = getTrackerEntry(key)
  if (cached && Date.now() - cached.ts < TRACKER_CACHE_TTL_MS) {
    console.debug('[RACE] tracker: cache hit', { tenantId, campaignId })
    return cached.data
  }
  try {
    console.debug('[RACE] tracker: fetching from API', { tenantId, campaignId })
    const url = campaignId
      ? `/api/tenants/${tenantId}/campaigns/tracker?campaign_id=${encodeURIComponent(campaignId)}`
      : `/api/tenants/${tenantId}/campaigns/tracker`
    const res = await apiFetch(url, {
      headers: { 'X-Session-ID': sessionId },
    })
    if (!res.ok) {
      console.warn('[RACE] tracker: API error', res.status)
      return cached?.data ?? null
    }
    const data = await res.json()
    const result = data.campaign ?? null
    setTrackerEntry(key, { data: result, ts: Date.now() })
    console.debug('[RACE] tracker: loaded', {
      campaign: result?.campaign_name,
      phases: result?.phases?.map((p: CampaignPhase) => p.phase_name),
    })
    return result
  } catch (err) {
    console.warn('[RACE] tracker: fetch failed', err)
    return cached?.data ?? null
  }
}

/** Thrown by fetch when the caller aborts. Not an error worth reporting or caching. */
export const isAbort = (err: unknown) =>
  err instanceof DOMException ? err.name === 'AbortError' : (err as Error)?.name === 'AbortError'

// While the server refreshes a phase in the background it answers at once with what it has
// ("refreshing": true): saved numbers, or the analytics store's with the rest "pending". The page
// then asks again every few seconds until the fresh numbers are saved (26 Nov 2026: the old
// read waited on every platform, and four phases at once froze the server for everyone).
const POLL_EVERY_MS = 6000
const POLL_MAX_TRIES = 25 // ~2.5 minutes: a refresh fans out to the platforms two phases at a time
// key -> each waiting caller's update function and its abort signal. One poll per key; a caller
// that aborts (left the view, changed the range) just stops being told, and the poll ends when
// nobody is left (review 26 Nov: one caller's abort used to end the poll for all of them).
const actualsPolls = new Map<string, Map<(rows: KPIActual[]) => void, AbortSignal | undefined>>()

const actualsUrl = (tenantId: string, campaignId: string, phaseName: string, startDate?: string | null, endDate?: string | null) => {
  let url = `/api/tenants/${tenantId}/campaigns/${campaignId}/actuals?phase=${encodeURIComponent(phaseName)}`
  if (startDate) url += `&start_date=${startDate}`
  if (endDate) url += `&end_date=${endDate}`
  return url
}

// Keep an answer for the day only when it is final: not refreshing, and made of saved numbers
// (saved_minutes_ago is null when nothing was saved, e.g. a "couldn't reach the platforms" row).
// Servers before 26 Nov 2026 send neither field: their answers were always final.
const finalAnswer = (data: { refreshing?: boolean; saved_minutes_ago?: number | null }) =>
  !data.refreshing && data.saved_minutes_ago !== null

const pollUntilFresh = (
  key: string,
  sessionId: string,
  url: string,
  onUpdate: ((rows: KPIActual[]) => void) | undefined,
  signal?: AbortSignal
) => {
  const existing = actualsPolls.get(key)
  if (existing) {
    if (onUpdate) existing.set(onUpdate, signal)
    return
  }
  const listeners = new Map<(rows: KPIActual[]) => void, AbortSignal | undefined>()
  if (onUpdate) listeners.set(onUpdate, signal)
  actualsPolls.set(key, listeners)
  const live = () => {
    for (const [fn, sig] of listeners) if (sig?.aborted) listeners.delete(fn)
    return listeners.size > 0
  }
  void (async () => {
    try {
      for (let i = 0; i < POLL_MAX_TRIES; i++) {
        await new Promise((r) => setTimeout(r, POLL_EVERY_MS))
        if (!live()) return
        const res = await apiFetch(url, { headers: { 'X-Session-ID': sessionId } })
        if (!res.ok) continue
        const data = await res.json()
        const rows: KPIActual[] | null = data.kpis ?? null
        if (!rows) continue
        if (finalAnswer(data)) setActualsEntry(key, { data: rows, ts: Date.now() })
        // checked again here: a caller that aborted while the request ran must not get these rows
        if (live()) listeners.forEach((_, fn) => fn(rows)) // the numbers fill in as soon as they land
        if (!data.refreshing) return
      }
    } catch (err) {
      console.warn('[RACE] actuals: refresh poll failed', { key, err })
    } finally {
      actualsPolls.delete(key)
    }
  })()
}

export const fetchPhaseActuals = async (
  sessionId: string,
  tenantId: string,
  campaignId: string,
  phaseName: string,
  startDate?: string | null,
  endDate?: string | null,
  // Aborting (the user navigated away or changed the range) frees the socket at once and
  // stops any follow-up polling for this read.
  signal?: AbortSignal,
  // Called with the fresh numbers when the server was still refreshing this phase. Without
  // it the caller keeps the first answer (which is never cached, so the next read asks again).
  onUpdate?: (rows: KPIActual[]) => void
): Promise<KPIActual[] | null> => {
  const dateKey = startDate && endDate ? `${startDate}:${endDate}` : 'default'
  const key = `${tenantId}:${campaignId}:${phaseName}:${dateKey}`
  const cached = getActualsEntry(key)
  if (cached && Date.now() - cached.ts < ACTUALS_CACHE_TTL_MS) {
    console.debug('[RACE] actuals: cache hit', { phaseName, dateKey })
    return cached.data
  }
  try {
    console.debug('[RACE] actuals: fetching from API', { campaignId, phaseName, startDate, endDate })
    const url = actualsUrl(tenantId, campaignId, phaseName, startDate, endDate)
    const res = await apiFetch(url, { headers: { 'X-Session-ID': sessionId }, signal })
    if (!res.ok) {
      console.warn('[RACE] actuals: API error', res.status, phaseName)
      return cached?.data ?? null
    }
    const data = await res.json()
    const result = data.kpis ?? null
    if (data.refreshing) {
      pollUntilFresh(key, sessionId, url, onUpdate, signal)
    } else if (finalAnswer(data)) {
      setActualsEntry(key, { data: result, ts: Date.now() })
    }
    console.debug('[RACE] actuals: loaded', {
      phase: phaseName,
      kpis: result?.map((k: KPIActual) => ({
        name: k.kpi_name,
        actual: k.actual_label ?? k.actual_value,
        target: k.target_value ?? k.target_numeric,
      })),
    })
    return result
  } catch (err) {
    // An abort is the caller saying it no longer wants this — not a failure, and it must
    // not overwrite good cached values with the stale fallback.
    if (isAbort(err)) throw err
    console.warn('[RACE] actuals: fetch failed', { phaseName, err })
    return cached?.data ?? null
  }
}

// ---------------------------------------------------------------------------
// Synchronous cache peeks (used by component to avoid skeleton flash)
// ---------------------------------------------------------------------------

/** Synchronous cache peek — returns cached tracker if available (not expired), else undefined */
export const getCachedTracker = (tenantId: string, campaignId?: string | null): CampaignTracker | null | undefined => {
  const key = campaignId ? `${tenantId}:${campaignId}` : tenantId
  const cached = getTrackerEntry(key)
  if (cached && Date.now() - cached.ts < TRACKER_CACHE_TTL_MS) return cached.data
  return undefined // undefined = not in cache (different from null = no campaign)
}

/** Synchronous cache peek for actuals */
export const getCachedActuals = (
  tenantId: string,
  campaignId: string,
  phaseName: string,
  startDate?: string | null,
  endDate?: string | null
): KPIActual[] | null | undefined => {
  const dateKey = startDate && endDate ? `${startDate}:${endDate}` : 'default'
  const key = `${tenantId}:${campaignId}:${phaseName}:${dateKey}`
  const cached = getActualsEntry(key)
  if (cached && Date.now() - cached.ts < ACTUALS_CACHE_TTL_MS) return cached.data
  return undefined
}

/** Clear all caches — call after workspace switch or manual refresh */
export const clearTrackerCache = () => {
  trackerCache.clear()
  actualsCache.clear()
  ssClear(SS_ACTUALS_PREFIX)
  // Tracker is in-memory only — no sessionStorage to clear
}

/** Trigger a server-side cache clear + re-warm for all phases, then clear local cache */
// Ad campaigns that spent money in the campaign's dates and aren't linked for them (from the analytics store, fast).
// Tracking check, 30 Oct 2026: DFSA's Google Display and three Meta campaigns ran unlinked, so their results never counted.
export interface UnlinkedAds {
  line: string | null
  ads: { platform: string; label: string; id: string; name: string; spend: number }[]
}
export const fetchUnlinkedAds = async (sessionId: string, tenantId: string, campaignId: string): Promise<UnlinkedAds | null> => {
  try {
    const res = await apiFetch(`/api/tenants/${tenantId}/campaigns/${campaignId}/unlinked-ads`, { headers: { 'X-Session-ID': sessionId } })
    return res.ok ? ((await res.json()) as UnlinkedAds) : null
  } catch {
    return null // a nudge is never worth an error on the tracker
  }
}

export const refreshCampaignActuals = async (
  sessionId: string,
  tenantId: string,
  campaignId: string,
  startDate: string | null = null,
  endDate: string | null = null
): Promise<void> => {
  // Clear local JS + sessionStorage caches so stale data isn't shown
  actualsCache.clear()
  ssClear(SS_ACTUALS_PREFIX)
  // Ask the server to re-fetch and overwrite its cache for the range on screen. It answers at
  // once and fetches in the background; the reload right after shows the earlier numbers and
  // fills in the fresh ones as they land (fetchPhaseActuals' onUpdate).
  const params = new URLSearchParams()
  if (startDate) params.set('start_date', startDate)
  if (endDate) params.set('end_date', endDate)
  const qs = params.toString() ? `?${params.toString()}` : ''
  await apiFetch(`/api/tenants/${tenantId}/campaigns/${campaignId}/actuals/refresh${qs}`, {
    method: 'POST',
    headers: { 'X-Session-ID': sessionId },
  })
}
