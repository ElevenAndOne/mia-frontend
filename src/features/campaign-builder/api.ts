// The new campaign page's calls: /api/tenants/{t}/campaign-builder (staff only while tested).

import { apiFetch } from '../../utils/api'
import type { AdFromPostPreview, Board, BriefField, BuildState, FlexWaiting, KpiGroup, LaunchState, PlanOp, PostTimes, ResultsState, StudioDrive, StudioState } from './types'

const base = (tenantId: string) => `/api/tenants/${tenantId}/campaign-builder`
const json = (sessionId: string) => ({ 'X-Session-ID': sessionId, 'Content-Type': 'application/json' })

type ValidationItem = { loc?: (string | number)[]; msg?: string; type?: string; ctx?: { max_length?: number } }

/** FastAPI's 422 detail is a list; turn its first item into a sentence a PM can act on
 *  (a long pasted brief used to show only "Request failed (422)", sweep 12 Nov). */
function validationMessage(items: ValidationItem[]): string {
  const it = items[0] ?? {}
  const field = String((it.loc ?? []).filter((p) => p !== 'body').slice(-1)[0] ?? 'text').replace(/_/g, ' ')
  if (it.type === 'string_too_long' && it.ctx?.max_length) {
    return `That's too long: the ${field} can be at most ${it.ctx.max_length.toLocaleString()} characters. Shorten it, or attach it as a file.`
  }
  return it.msg ? `${it.msg} (${field})` : 'Some of what was sent could not be read.'
}

async function check<T>(res: Response): Promise<T> {
  if (res.ok) return res.json() as Promise<T>
  let detail = `Request failed (${res.status})`
  try {
    const body = await res.json()
    if (typeof body?.detail === 'string') detail = body.detail
    else if (Array.isArray(body?.detail) && body.detail.length) detail = validationMessage(body.detail)
  } catch {
    // keep the status line
  }
  // the status rides on the error, so a page can tell "not yours / gone" (403, 404) from a hiccup worth retrying
  throw Object.assign(new Error(detail), { status: res.status })
}

/** Make this the campaign the home tracker shows (the workspace's starred campaign). Admin-only on the server: a
 *  member gets a plain reason instead of the silent failure the home dropdown gives (home tracker plan, 2 Nov). */
export async function showOnHome(sessionId: string, tenantId: string, campaignId: string): Promise<void> {
  const res = await apiFetch(`/api/tenants/${tenantId}/campaigns/${campaignId}/set-primary`, {
    method: 'PATCH',
    headers: { 'X-Session-ID': sessionId },
  })
  if (res.status === 403) throw new Error('Only a workspace admin can choose the campaign on home.')
  await check(res)
}

/** Read and save the workspace brand guide from the builder page (the same two calls as Settings → Brand Guide, saved
 *  as read: the PM can review the fields in Settings). Admin-only on the server, said plainly here (3 Nov). */
export async function addBrandGuide(sessionId: string, tenantId: string, file: File): Promise<void> {
  const form = new FormData()
  form.append('file', file)
  const admin = 'Only a workspace admin can add the brand guide.'
  const q = `session_id=${encodeURIComponent(sessionId)}&tenant_id=${encodeURIComponent(tenantId)}`
  const read = await apiFetch(`/api/marketing-context/upload-brand-guide?${q}`, { method: 'POST', body: form })
  if (read.status === 403) throw new Error(admin)
  const got = await check<{ filename: string; extracted: Record<string, unknown>; brand_guide_raw: string }>(read)
  const save = await apiFetch('/api/marketing-context/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      session_id: sessionId,
      tenant_id: tenantId,
      brand_guide_filename: got.filename,
      brand_guide_raw: got.brand_guide_raw,
      brand_guide_extracted: got.extracted,
    }),
  })
  if (save.status === 403) throw new Error(admin)
  await check(save)
}

export async function fetchBuild(sessionId: string, tenantId: string, campaignId: string): Promise<BuildState> {
  return check(await apiFetch(`${base(tenantId)}/${campaignId}`, { headers: { 'X-Session-ID': sessionId } }))
}

export async function startBuild(
  sessionId: string,
  tenantId: string,
  body: { pm_text: string; deck_text?: string; name?: string; client_type?: ClientType },
): Promise<{ campaign_id: string }> {
  return check(await apiFetch(base(tenantId), { method: 'POST', headers: json(sessionId), body: JSON.stringify(body) }))
}

// A BPO client's campaign (19 Nov 2026): their document is the brief, Mia asks only what's vital and missing from it,
// and there are no KPIs or ad budget. Chosen on the new-campaign page, kept for the campaign's life.
export type ClientType = 'campaign' | 'bpo'

export async function saveBrief(
  sessionId: string,
  tenantId: string,
  campaignId: string,
  fields: Partial<Record<BriefField | 'playbook', unknown>>,
  name?: string,
  answered?: { id: string; answer: string | null; revise?: boolean; was?: string | null }[],
): Promise<{ version: number }> {
  return check(
    await apiFetch(`${base(tenantId)}/${campaignId}/brief`, {
      method: 'PUT',
      headers: json(sessionId),
      body: JSON.stringify({ fields, name, answered }),
    }),
  )
}

export async function redraftBrief(sessionId: string, tenantId: string, campaignId: string, answers: string[]) {
  return check<{ run_id: string }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/brief/redraft`, {
      method: 'POST',
      headers: json(sessionId),
      body: JSON.stringify({ answers }),
    }),
  )
}

export async function makePlan(sessionId: string, tenantId: string, campaignId: string) {
  return check<{ run_id: string }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/plan`, { method: 'POST', headers: json(sessionId) }),
  )
}

// After a big brief change: keep this plan with the new brief instead of remaking it.
export async function keepPlan(sessionId: string, tenantId: string, campaignId: string) {
  return check<{ ok: boolean }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/plan/keep`, { method: 'POST', headers: json(sessionId) }),
  )
}

// Skip a question: Mia decides and says what she assumed.
export async function skipQuestion(sessionId: string, tenantId: string, campaignId: string, id: string) {
  return check<{ assumed: string }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/questions/${id}/skip`, { method: 'POST', headers: json(sessionId) }),
  )
}

// Mia's numbers into every empty target box (for plans made before she did it while planning).
export async function fillTargets(sessionId: string, tenantId: string, campaignId: string) {
  return check<{ filled: number }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/targets/fill`, { method: 'POST', headers: json(sessionId) }),
  )
}

// Mia checks the campaign as it stands now.
export async function finalCheck(sessionId: string, tenantId: string, campaignId: string) {
  return check<Record<string, unknown>>(
    await apiFetch(`${base(tenantId)}/${campaignId}/plan/check`, { method: 'POST', headers: json(sessionId) }),
  )
}

// A change the chat proposed: Apply applies exactly the stored edits; Not now drops them.
export async function applyChange(sessionId: string, tenantId: string, campaignId: string, id: string) {
  return check<{ ok: boolean }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/pending/${id}/apply`, { method: 'POST', headers: json(sessionId) }),
  )
}

// "Fix it to follow what I decided" on a final-check finding: one card that fixes the whole job, shown on the finding.
// Written in the background: the page polls (state.fixing) until the card or the reason (state.fix_errors) shows.
export async function fixFinding(sessionId: string, tenantId: string, campaignId: string, label: string, how?: string) {
  return check<{ started?: boolean; card?: { id: string; summary: string[] } }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/findings/fix`, {
      method: 'POST',
      headers: json(sessionId),
      body: JSON.stringify({ label, how: how ?? null }),
    }),
  )
}

// "Fix all": one fix per job with findings, written in the background (retest 24 Nov, E27); "Apply all" applies every
// waiting fix card in one go.
export async function fixAllFindings(sessionId: string, tenantId: string, campaignId: string) {
  return check<{ started: string[] }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/findings/fix-all`, { method: 'POST', headers: json(sessionId) }),
  )
}

export async function applyAllFixes(sessionId: string, tenantId: string, campaignId: string) {
  return check<{ applied: number; failed: string[] }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/findings/apply-all`, { method: 'POST', headers: json(sessionId) }),
  )
}

export async function dropChange(sessionId: string, tenantId: string, campaignId: string, id: string) {
  return check<{ ok: boolean }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/pending/${id}`, { method: 'DELETE', headers: json(sessionId) }),
  )
}

/** A chat canvas deliverable, as the canvas parsed it: the job's words and how it runs (budget, flight, measure). */
export interface CanvasJob {
  phase: string
  name: string
  channel: string
  format?: string
  primary_text?: string
  hashtags?: string
  headline?: string
  description?: string
  headlines?: string[]
  descriptions?: string[]
  keywords?: string[]
  cta?: string
  link?: string
  visuals?: string[]
  media?: string[]
  notes?: { label: string; value: string }[]
  conversation_id?: string
  document_id?: string
}

/** "Add to campaign" on the chat canvas for a builder campaign: one card on its page, applied there (step 5). */
export async function addFromCanvas(sessionId: string, tenantId: string, campaignId: string, job: CanvasJob) {
  return check<{ card_id: string; change: string[] }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/from-canvas`, {
      method: 'POST',
      headers: json(sessionId),
      body: JSON.stringify(job),
    }),
  )
}

// Put back what an answer changed in the plan; the answer stays answered.
export async function undoAnswer(sessionId: string, tenantId: string, campaignId: string, questionId: string) {
  return check<BuildState>(
    await apiFetch(`${base(tenantId)}/${campaignId}/answers/${encodeURIComponent(questionId)}/undo`, {
      method: 'POST',
      headers: json(sessionId),
    }),
  )
}

export async function editPlan(sessionId: string, tenantId: string, campaignId: string, ops: PlanOp[]) {
  return check<BuildState>(
    await apiFetch(`${base(tenantId)}/${campaignId}/plan`, {
      method: 'PATCH',
      headers: json(sessionId),
      body: JSON.stringify({ ops }),
    }),
  )
}

// pastFindings: the PM confirmed approving past the open findings of Mia's final check (the server asks once).
export async function approvePlan(sessionId: string, tenantId: string, campaignId: string, pastFindings = false) {
  return check<{ campaign_id: string; status: string }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/approve${pastFindings ? '?past_findings=true' : ''}`, {
      method: 'POST',
      headers: json(sessionId),
    }),
  )
}

export async function fetchKpiOptions(sessionId: string, tenantId: string, campaignId: string) {
  return check<{ groups: KpiGroup[] }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/kpis`, { headers: { 'X-Session-ID': sessionId } }),
  )
}

export async function discardDraft(sessionId: string, tenantId: string, campaignId: string) {
  return check<{ discarded: string }>(
    await apiFetch(`${base(tenantId)}/${campaignId}`, { method: 'DELETE', headers: { 'X-Session-ID': sessionId } }),
  )
}

export async function writeWords(sessionId: string, tenantId: string, campaignId: string, jobIds?: string[], rewrite = false) {
  return check<{ run_id: string }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/words`, {
      method: 'POST',
      headers: json(sessionId),
      body: JSON.stringify({ job_ids: jobIds ?? null, rewrite }),
    }),
  )
}

export async function fetchStudio(sessionId: string, tenantId: string, campaignId: string) {
  return check<StudioState>(await apiFetch(`${base(tenantId)}/${campaignId}/studio`, { headers: { 'X-Session-ID': sessionId } }))
}

export async function editStudio(
  sessionId: string,
  tenantId: string,
  campaignId: string,
  changes: { asset_id: string; credits?: number | null; include?: boolean; assignees?: { email: string; name: string }[] }[],
  confirmAll = false,
) {
  return check<{ ok: boolean }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/studio`, {
      method: 'PATCH',
      headers: json(sessionId),
      body: JSON.stringify({ changes, confirm_all: confirmAll }),
    }),
  )
}

// An ad's headline and text, typed on its Launch card (23 Nov): only what's given changes
export async function saveAdWords(sessionId: string, tenantId: string, campaignId: string, assetId: string,
  words: { headline?: string; text?: string }) {
  return check<{ ok: boolean; headline: string | null; text: string | null }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/launch/words`, {
      method: 'POST',
      headers: json(sessionId),
      body: JSON.stringify({ asset_id: assetId, ...words }),
    }),
  )
}

// The link people land on, set or changed on a paid ad that isn't out yet, at any stage (11 Dec: an organic post
// Flex made a paid ad after its files came in had nowhere to type it). Mia adds the tracking tags.
export async function saveAdLink(sessionId: string, tenantId: string, campaignId: string, assetId: string, link: string) {
  return check<{ ok: boolean; name: string; final_url: string | null; taken_in: boolean; note?: string }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/launch/link`, {
      method: 'POST',
      headers: json(sessionId),
      body: JSON.stringify({ asset_id: assetId, link }),
    }),
  )
}

// Where this client's ads run: asked once on the first push and saved for the workspace (23 Nov)
export async function saveAdCountries(sessionId: string, tenantId: string, countries: string[]) {
  return check<{ countries: string[] }>(
    await apiFetch(`/api/tenants/${tenantId}/ad-countries`, {
      method: 'PUT',
      headers: json(sessionId),
      body: JSON.stringify({ countries }),
    }),
  )
}

export async function sendToFlex(sessionId: string, tenantId: string, campaignId: string, actingUserEmail: string) {
  // brief_cut: what had to be cut from a job's brief to fit Flex's limits (23 Nov), by job name
  return check<{ sent: number; jobs: number; brief_cut?: Record<string, string[]>; not_linked_to_clickup?: string[] }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/studio/send`, {
      method: 'POST',
      headers: json(sessionId),
      body: JSON.stringify({ acting_user_email: actingUserEmail }),
    }),
  )
}

// Take a sent job back: Flex cancels it while nobody has started it (review 26 Nov, E8: the route had no caller)
export async function cancelInFlex(sessionId: string, tenantId: string, campaignId: string, assetId: string, actingUserEmail: string) {
  return check<{ status?: string }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/studio/jobs/${encodeURIComponent(assetId)}/cancel`, {
      method: 'POST',
      headers: json(sessionId),
      body: JSON.stringify({ acting_user_email: actingUserEmail }),
    }),
  )
}

export async function withdrawChangeRequest(sessionId: string, tenantId: string, campaignId: string, miaRequestId: string) {
  return check<{ status: string }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/studio/requests/${encodeURIComponent(miaRequestId)}/withdraw`, {
      method: 'POST',
      headers: json(sessionId),
    }),
  )
}

// Flex has different words for one of Mia's fields (J1): use Flex's on the job, or keep Mia's
export async function decideFlexSuggestion(
  sessionId: string,
  tenantId: string,
  campaignId: string,
  assetId: string,
  field: string,
  use: boolean,
) {
  return check<{ ok: boolean; field: string; used: boolean }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/studio/jobs/${encodeURIComponent(assetId)}/suggestion`, {
      method: 'POST',
      headers: json(sessionId),
      body: JSON.stringify({ field, use }),
    }),
  )
}

export async function decideIdea(
  sessionId: string,
  tenantId: string,
  campaignId: string,
  ideaId: number | string,
  status: 'new' | 'asked' | 'set_aside',
) {
  return check<{ status: string }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/studio/ideas/${encodeURIComponent(String(ideaId))}`, {
      method: 'PATCH',
      headers: json(sessionId),
      body: JSON.stringify({ status }),
    }),
  )
}

export async function refreshFromFlex(sessionId: string, tenantId: string, campaignId: string) {
  return check<{ updated: number }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/studio/refresh`, { method: 'POST', headers: json(sessionId) }),
  )
}

// Work that starts in Flex (Flex's note, 4 Dec): client tasks made in Flex and client requests waiting for a Mia job
export async function fetchFlexWaiting(sessionId: string, tenantId: string, campaignId: string): Promise<FlexWaiting> {
  return check(await apiFetch(`${base(tenantId)}/${campaignId}/studio/flex-waiting`, { headers: { 'X-Session-ID': sessionId } }))
}

// The same list with no campaign open (the campaigns page): which Mia campaign each belongs to, or that none holds it
export async function fetchFlexWaitingAll(sessionId: string, tenantId: string): Promise<FlexWaiting> {
  return check(await apiFetch(`${base(tenantId)}/flex-waiting`, { headers: { 'X-Session-ID': sessionId } }))
}

// Make the Mia campaign that holds one Flex campaign's work (a client's Ad hoc campaign, or one made in Flex)
export async function makeFlexHome(sessionId: string, tenantId: string, flexCampaignId: string) {
  return check<{ campaign_id: string; name: string; already: boolean }>(
    await apiFetch(`${base(tenantId)}/flex-waiting/home`, {
      method: 'POST',
      headers: json(sessionId),
      body: JSON.stringify({ flex_campaign_id: flexCampaignId }),
    }),
  )
}

export async function addFlexWaiting(
  sessionId: string, tenantId: string, campaignId: string, items: { kind: string; id: string }[], phase: string | null,
) {
  return check<{ added: number; jobs: string[]; phase: string | null }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/studio/flex-waiting/add`, {
      method: 'POST',
      headers: json(sessionId),
      body: JSON.stringify({ items, phase }),
    }),
  )
}

// Try again after the Drive folders failed: clears the error and makes them again in the background (naming step 4)
export async function retryDriveFolders(sessionId: string, tenantId: string, campaignId: string) {
  return check<StudioDrive>(
    await apiFetch(`${base(tenantId)}/${campaignId}/studio/drive/retry`, { method: 'POST', headers: json(sessionId) }),
  )
}

export async function fetchBoard(sessionId: string, tenantId: string): Promise<Board> {
  return check(await apiFetch(base(tenantId), { headers: { 'X-Session-ID': sessionId } }))
}

export interface ClientRule {
  rule_id: string
  text: string
  kind: string
  by: string | null
  added: string | null
  origin: 'person' | 'learned'
  /** 'campaign': a note for this campaign only (sent when fetchRules is given a campaign). */
  scope?: 'campaign' | 'workspace'
  /** Where it came from: 'claude' shows as From Claude. */
  from?: string | null
  /** false: past the cap plans and words read (only the newest are read), so Mia doesn't follow it now. */
  followed?: boolean
}

export async function fetchRules(sessionId: string, tenantId: string, campaignId?: string): Promise<{ rules: ClientRule[] }> {
  const q = campaignId ? `?campaign_id=${encodeURIComponent(campaignId)}` : ''
  return check(await apiFetch(`${base(tenantId)}/rules${q}`, { headers: { 'X-Session-ID': sessionId } }))
}

export async function addRule(sessionId: string, tenantId: string, text: string, kind = 'constraint'): Promise<unknown> {
  return check(
    await apiFetch(`${base(tenantId)}/rules`, { method: 'POST', headers: json(sessionId), body: JSON.stringify({ text, kind }) }),
  )
}

export async function removeRule(sessionId: string, tenantId: string, ruleId: string): Promise<unknown> {
  return check(await apiFetch(`${base(tenantId)}/rules/${ruleId}`, { method: 'DELETE', headers: { 'X-Session-ID': sessionId } }))
}

export async function fetchPlaybooks(sessionId: string, tenantId: string): Promise<{ playbooks: { slug: string; name: string; summary: string }[] }> {
  return check(await apiFetch(`${base(tenantId)}/playbooks`, { headers: { 'X-Session-ID': sessionId } }))
}

export interface DeckRead {
  text: string
  how: string
  pages: number | null
  filename: string
  chars: number
  note?: string | null
}

// A deck read: 'done' comes back with the text; a picture-only PDF comes back 'reading' with a deck_id to poll.
interface DeckJobRead extends Partial<DeckRead> {
  status: 'done' | 'reading' | 'failed'
  deck_id?: string
  error?: string
}

const deckSleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// The client's deck or brief as text (PDF, PowerPoint, Word, text). Slides that are pictures are transcribed by
// Claude on a background job the page polls, so a big picture-deck never hits the gateway's ~100s request timeout
// (H1, 18 Dec). The poll is hidden here, so callers still just await a finished DeckRead.
export async function readDeck(sessionId: string, tenantId: string, file: File): Promise<DeckRead> {
  const form = new FormData()
  form.append('file', file)
  const first: DeckJobRead = await check(
    await apiFetch(`${base(tenantId)}/deck`, { method: 'POST', headers: { 'X-Session-ID': sessionId }, body: form }),
  )
  if (first.status === 'done') return first as DeckRead
  const deckId = first.deck_id
  if (!deckId) throw new Error('could not be read')
  // poll until the background read finishes; ~6 min cap (parallel transcription is about one batch, well under).
  // A failed poll (a blip, or a deploy restart — the very thing this design survives) is swallowed: the backend
  // keeps the row's images and resumes the read, so we keep polling rather than drop the upload.
  for (let i = 0; i < 150; i++) {
    await deckSleep(2500)
    let r: DeckJobRead
    try {
      r = await check(await apiFetch(`${base(tenantId)}/deck/${deckId}`, { headers: { 'X-Session-ID': sessionId } }))
    } catch {
      continue
    }
    if (r.status === 'done') return r as DeckRead
    if (r.status === 'failed') throw new Error(r.error || 'could not be read')
  }
  throw new Error('still reading — add it again in a moment')
}

export async function repricePlan(sessionId: string, tenantId: string, campaignId: string): Promise<{ priced: number; jobs: number }> {
  return check(await apiFetch(`${base(tenantId)}/${campaignId}/plan/reprice`, { method: 'POST', headers: { 'X-Session-ID': sessionId } }))
}

export async function fetchLaunch(sessionId: string, tenantId: string, campaignId: string): Promise<LaunchState> {
  return check(await apiFetch(`${base(tenantId)}/${campaignId}/launch`, { headers: { 'X-Session-ID': sessionId } }))
}

// Mia's suggested post time per network, from the client's own posts (the Schedule card, 10 Dec)
export async function fetchPostTimes(sessionId: string, tenantId: string, campaignId: string): Promise<PostTimes> {
  return check(await apiFetch(`${base(tenantId)}/${campaignId}/launch/post-times`, { headers: { 'X-Session-ID': sessionId } }))
}

// A Meta ad from a post job's Meta ad files in Flex (10 Dec): what it would make, then the person's Yes
export async function adFromPost(
  sessionId: string,
  tenantId: string,
  campaignId: string,
  body: { asset_id: string; final_url?: string | null; file_ids?: string[]; words?: { headline: string | null; text: string | null } },
  previewOnly: boolean,
): Promise<AdFromPostPreview> {
  return check(
    await apiFetch(`${base(tenantId)}/${campaignId}/launch/ad-from-post${previewOnly ? '/preview' : ''}`, {
      method: 'POST',
      headers: json(sessionId),
      body: JSON.stringify(body),
    }),
  )
}

// Mark every listed job worked outside Flex live at once, each on its own launch day (25 Nov)
export async function markAllLive(
  sessionId: string,
  tenantId: string,
  campaignId: string,
  assetIds: string[],
): Promise<{ ok: boolean; marked: number; skipped: number; message?: string }> {
  return check(
    await apiFetch(`${base(tenantId)}/${campaignId}/launch/mark-all`, {
      method: 'POST',
      headers: json(sessionId),
      body: JSON.stringify({ asset_ids: assetIds }),
    }),
  )
}

export async function launchAction(
  sessionId: string,
  tenantId: string,
  campaignId: string,
  // use-delivery: "Use them anyway", a job's _Delivery files taken in before Flex signs it off (C2)
  what: 'take-in' | 'mark' | 'schedule' | 'not-on-page' | 'use-delivery' | 'confirm-channel' | 'ask-channel-change',
  body: Record<string, unknown>,
): Promise<unknown> {
  return check(
    await apiFetch(`${base(tenantId)}/${campaignId}/launch/${what}`, { method: 'POST', headers: json(sessionId), body: JSON.stringify(body) }),
  )
}

export async function fetchResults(sessionId: string, tenantId: string, campaignId: string): Promise<ResultsState> {
  return check(await apiFetch(`${base(tenantId)}/${campaignId}/results`, { headers: { 'X-Session-ID': sessionId } }))
}

/** Each pushed ad's and published post's own numbers since the campaign started (step 4, 16 Nov). */
export interface JobResult {
  job_id: string
  name: string
  phase: string
  channel: string
  format?: string | null
  angle?: string | null
  platform: string
  read: boolean
  impressions?: number
  clicks?: number
  ctr?: number | null
  cpc?: number | null
  spend?: number
  leads?: number
  conversions?: number
  views?: number | null
  engagements?: number | null
}

/** The campaign's job code (OAO in OAO-07), before its first push (step 7, 16 Nov). */
export async function setJobCode(sessionId: string, tenantId: string, campaignId: string, code: string): Promise<{ code: string }> {
  return check(await apiFetch(`${base(tenantId)}/${campaignId}/job-code`, {
    method: 'PUT',
    headers: json(sessionId),
    body: JSON.stringify({ code }),
  }))
}

export async function fetchJobResults(sessionId: string, tenantId: string, campaignId: string, refresh = false): Promise<{
  jobs: JobResult[]
  problems: string[]
  window: { start: string; end: string }
}> {
  return check(await apiFetch(`${base(tenantId)}/${campaignId}/results/jobs${refresh ? '?refresh=true' : ''}`, {
    headers: { 'X-Session-ID': sessionId },
  }))
}

export async function writeDebrief(sessionId: string, tenantId: string, campaignId: string): Promise<{ status: string; reason?: string }> {
  return check(await apiFetch(`${base(tenantId)}/${campaignId}/results/debrief`, { method: 'POST', headers: json(sessionId) }))
}

// The guide attached to this campaign, and the guides uploaded in Settings it could attach (only an attached one is
// read as this campaign's guide; 22 Oct).
export interface GuideOption {
  id: string
  filename: string
  uploaded: string | null
  campaign_name?: string | null
  attached_to?: string | null
}
export async function fetchGuides(
  sessionId: string,
  tenantId: string,
  campaignId: string,
): Promise<{ attached: GuideOption | null; available: GuideOption[] }> {
  return check(await apiFetch(`${base(tenantId)}/${campaignId}/guides`, { headers: { 'X-Session-ID': sessionId } }))
}

export async function attachGuide(
  sessionId: string,
  tenantId: string,
  campaignId: string,
  guideId: string | null,
): Promise<{ attached: string | null; run_id: string | null }> {
  return check(
    await apiFetch(`${base(tenantId)}/${campaignId}/guide`, {
      method: 'PUT',
      headers: json(sessionId),
      body: JSON.stringify({ guide_id: guideId }),
    }),
  )
}

// "These are right": Mia's drafted brief fields become the PM's (no new brief version, so the plan stays current).
export async function confirmBrief(sessionId: string, tenantId: string, campaignId: string, fields: string[]) {
  return check<{ set_by_pm: string[] }>(
    await apiFetch(`${base(tenantId)}/${campaignId}/brief/confirm`, {
      method: 'POST',
      headers: json(sessionId),
      body: JSON.stringify({ fields }),
    }),
  )
}

/** What counts as a lead (backend services/lead_source.py, docs2/LEAD_COUNTING_PLAN_2026-12-15.md). */
export interface LeadOption {
  event_name: string
  label: string
  count_90d: number
  marked_by: string[]
}
export interface LeadSourceState {
  has_leads_kpi: boolean
  current: { scope: 'client' | 'campaign'; event_name: string | null; label: string; set_by?: string | null; why?: string | null; fixed?: boolean } | null
  options: LeadOption[]
  question: string | null
  just_set?: boolean // Mia set the client's lead just now
}
const leadUrl = (tenantId: string, campaignId: string) => `/api/tenants/${tenantId}/campaigns/${campaignId}/lead-source`

export async function fetchLeadSource(sessionId: string, tenantId: string, campaignId: string, choices = false): Promise<LeadSourceState> {
  return check(await apiFetch(`${leadUrl(tenantId, campaignId)}${choices ? '?choices=1' : ''}`, { headers: { 'X-Session-ID': sessionId } }))
}

export async function saveLeadSource(
  sessionId: string, tenantId: string, campaignId: string, eventName: string | null, onlyThisCampaign: boolean,
): Promise<LeadSourceState> {
  return check(await apiFetch(leadUrl(tenantId, campaignId), {
    method: 'PUT',
    headers: json(sessionId),
    body: JSON.stringify({ event_name: eventName, only_this_campaign: onlyThisCampaign }),
  }))
}
