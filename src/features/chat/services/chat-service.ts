import { apiFetch } from '../../../utils/api'
import { normalizeDateRange } from '../../../utils/date-range'

interface ChatHistoryMessage {
  role: 'user' | 'assistant'
  content: string
  /** chat_history row id (assistant messages loaded from history) — feedback target. */
  history_id?: number
  /** This user's existing vote on the message: 1 / -1 / null. */
  feedback?: 1 | -1 | null
  /** Turn timestamp (ISO) — used to re-anchor generated images to their turns. */
  at?: string | null
  /** Filenames attached with a user message — re-renders the attachment pills on reload. */
  documents?: string[]
}

export interface AttachedDocument {
  filename: string
  content?: string // text-based files (CSV, Excel)
  b64?: string // PDFs (sent as native Claude document block)
}

// --- Canvas (highlight-to-edit) ---------------------------------------------

/** A deliverable Mia rendered in the canvas pane (post copy, brief, ad copy…). */
export interface CanvasDocument {
  id: string // stable document_id across versions
  title: string
  content: string // markdown
  doc_type: string // social_post | ad_copy | email | campaign_brief | content_calendar | generic
  version: number
  created_by?: 'mia' | 'user'
  created_at?: string | null
}

/** A highlighted span the user wants Mia to change. */
export interface DocumentSelection {
  text: string
  start?: number
  end?: number
}

/** Sent on an edit turn so Mia edits the right document (span-patch or full rewrite). */
export interface DocumentContext {
  document_id: string
  title?: string
  doc_type?: string
  current_content: string
  version: number
  selection?: DocumentSelection
}

interface ChatRequestPayload {
  message: string
  /** Short line shown as the user's bubble when message is a long built-in instruction. */
  display_text?: string
  session_id: string | null
  user_id: string
  google_ads_id?: string
  ga4_property_id?: string
  date_range: string
  selected_platforms?: string[]
  conversation_history?: ChatHistoryMessage[]
  conversation_id?: string
  images?: string[]
  /** Parallel to images: original filenames, so Mia can label "Image 2 of 2: frame-3.png". */
  image_names?: string[]
  documents?: AttachedDocument[]
  campaign_id?: string
  start_date?: string
  end_date?: string
  workspace_hint?: string
  document_context?: DocumentContext // set when the user is editing a canvas document
  asset_context?: AssetContext // set when the user is editing a campaign asset (builder canvas)
  edit_target_asset_id?: string // image pinned in chat — the next generation edits THIS one
  no_track?: boolean // throwaway turn (campaign slide-over edits) — skip Recent Chats
  confirm_save?: boolean // the Save as draft button under a campaign summary
  campaign_page_id?: string // the new campaign page's docked chat: the draft being built
}

export interface RecentConversation {
  conversation_id: string
  title: string
  is_pinned: boolean
  last_at: string | null
  message_count: number
  /** The first thing the user asked — the second line in Recent Chats. */
  first_question?: string | null
}

export interface PendingAction {
  action_type: string
  platform: string
  summary: string
  params: Record<string, unknown>
  continue_chain?: boolean
}

export interface ChatResponse {
  success: boolean
  claude_response?: string
  pending_action?: PendingAction
  skill_workspaces?: string[]
  /** Saved chat_history row id — attach to the message so thumbs feedback can target it. */
  history_id?: number
  error?: string
}

export const confirmAction = async (
  sessionId: string,
  action: PendingAction
): Promise<{ success: boolean; workflow_id?: string; error?: string }> => {
  const response = await apiFetch('/api/actions/confirm', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Session-ID': sessionId,
    },
    body: JSON.stringify({
      action_type: action.action_type,
      platform: action.platform,
      params: action.params,
    }),
  })
  if (!response.ok) {
    // Surface the backend's real reason (FastAPI puts it in `detail`) instead of a
    // generic failure — otherwise every rejection shows the same "Action failed" card.
    let detail = `HTTP ${response.status}: ${response.statusText}`
    try {
      const body = await response.json()
      detail = (body?.detail as string) || (body?.error as string) || detail
    } catch {
      /* non-JSON error body — keep the status line */
    }
    return { success: false, error: detail }
  }
  return response.json()
}

export interface MetaPreviewState {
  id?: string
  name?: string
  status?: string
  daily_budget?: number | null
  lifetime_budget?: number | null
  start_time?: string | null
  end_time?: string | null
}

export interface MetaReachEstimate {
  available?: boolean
  estimate_ready?: boolean
  estimate_mau_lower_bound?: number | null
  estimate_mau_upper_bound?: number | null
  estimate_dau?: number | null
  reason?: string
}

export interface MetaPreview {
  available: boolean
  level?: string
  before?: MetaPreviewState
  after?: MetaPreviewState
  // Creation previews (ad set) have no before-state to diff — the backend returns an
  // audience reach estimate instead.
  create?: boolean
  reach_estimate?: MetaReachEstimate
  error?: string
}

/**
 * Fetch the current vs projected state for a proposed Meta write, for the
 * confirm card's before→after diff. Best-effort: returns {available:false} on
 * any error so the card silently falls back to the text summary.
 */
export const fetchMetaPreview = async (
  sessionId: string,
  action: PendingAction
): Promise<MetaPreview> => {
  try {
    const response = await apiFetch('/api/actions/meta/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-ID': sessionId },
      body: JSON.stringify({ action_type: action.action_type, params: action.params }),
    })
    if (!response.ok) return { available: false }
    return response.json()
  } catch {
    return { available: false }
  }
}

export interface GooglePreviewState {
  id?: string
  name?: string
  status?: string // ENABLED | PAUSED | REMOVED
  serving_status?: string
  bidding_strategy?: string
  daily_budget?: number | null
  budget_is_shared?: boolean
  start_date?: string | null
  end_date?: string | null
  campaign_name?: string // ad_group level: the parent campaign
}

export interface GooglePreview {
  available: boolean
  level?: string // 'campaign' | 'ad_group'
  before?: GooglePreviewState
  after?: GooglePreviewState
  warning?: string // e.g. shared-budget refusal heads-up
  error?: string
}

/**
 * Fetch the current vs projected state for a proposed Google Ads write, for the
 * confirm card's before→after diff. Best-effort: returns {available:false} on
 * any error so the card silently falls back to the text summary.
 */
export const fetchGooglePreview = async (
  sessionId: string,
  action: PendingAction
): Promise<GooglePreview> => {
  try {
    const response = await apiFetch('/api/actions/google/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-ID': sessionId },
      body: JSON.stringify({ action_type: action.action_type, params: action.params }),
    })
    if (!response.ok) return { available: false }
    return response.json()
  } catch {
    return { available: false }
  }
}

export const pollActionStatus = async (
  sessionId: string,
  workflowId: string
): Promise<{ status: string; result?: Record<string, unknown> }> => {
  const response = await apiFetch(`/api/actions/status/${workflowId}`, {
    headers: { 'X-Session-ID': sessionId },
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`)
  return response.json()
}

export const uploadChatFile = async (
  sessionId: string,
  file: File
): Promise<
  | { type: 'image'; data_url: string }
  | { type: 'document'; filename: string; content: string; b64?: never }
  | { type: 'document'; filename: string; b64: string; content?: string }
  | { type: 'pdf_images'; filename: string; pages: string[] }
> => {
  const formData = new FormData()
  formData.append('file', file)
  const response = await apiFetch('/api/chat/v2/upload', {
    method: 'POST',
    headers: { 'X-Session-ID': sessionId },
    body: formData,
  })
  if (!response.ok) throw new Error(`Upload failed: ${response.status}`)
  return response.json()
}

export const sendChatMessage = async (payload: ChatRequestPayload, signal?: AbortSignal) => {
  const v2Payload = {
    message: payload.message,
    display_text: payload.display_text,
    session_id: payload.session_id,
    date_range: normalizeDateRange(payload.date_range),
    selected_platforms: payload.selected_platforms,
    conversation_history: payload.conversation_history,
    conversation_id: payload.conversation_id,
    ...(payload.images?.length ? { images: payload.images } : {}),
    ...(payload.image_names?.length ? { image_names: payload.image_names } : {}),
    ...(payload.documents?.length ? { documents: payload.documents } : {}),
    ...(payload.campaign_id
      ? {
          campaign_id: payload.campaign_id,
          start_date: payload.start_date,
          end_date: payload.end_date,
        }
      : {}),
    ...(payload.workspace_hint ? { workspace_hint: payload.workspace_hint } : {}),
    ...(payload.document_context ? { document_context: payload.document_context } : {}),
    ...(payload.confirm_save ? { confirm_save: true } : {}),
  }

  const response = await apiFetch('/api/chat/v2', {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'X-Session-ID': payload.session_id || 'default',
    },
    body: JSON.stringify(v2Payload),
  })

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`)
  }

  return response.json() as Promise<ChatResponse>
}

/** Emitted by the campaign builder each time Mia saves a phase (builder canvas). */
export interface CampaignSavedEvent {
  campaign_id: string
  campaign_name?: string
  phases_saved?: string[]
}

/** Highlighted selection on a SAVED campaign asset's preview (builder canvas edit). */
export interface AssetContext {
  asset_id: string
  campaign_id: string
  asset_name?: string
  /** Current values of the editable fields — Mia picks the one containing the selection. */
  fields: {
    key_message?: string | null
    cta?: string | null
    headline?: string | null
  }
  selection: { text: string }
}

/** Emitted after edit_asset_field splices a span into an asset field. */
export interface AssetUpdatedEvent {
  asset_id: string
  campaign_id?: string
  field: string
  value: string
}

/**
 * Emitted when Mia starts (or finishes) generating creative in chat — anchors an image
 * card in the message. `generating` jobs are polled via the Mia Create job/set endpoints;
 * `done` tools (composite / placement set) already carry their finished images.
 */
export interface ImageJobEvent {
  tool: 'generate_creative' | 'composite_creative' | 'make_placement_set'
  status: 'generating' | 'done'
  job_id?: string | null
  job_ids?: string[] | null
  variant_group?: string | null
  num_images?: number
  aspect_ratio?: string | null
  destination?: string | null
  cdn_urls?: string[] | null
  /** Sync tools return their stored assets — real ids make tiles pinnable immediately. */
  assets?: { asset_id: string; cdn_url: string; ratio?: string | null }[] | null
  /** 'edit' → the card keeps polling briefly after the image lands for the drift verdict. */
  reference_mode?: string | null
  /** Basic: the canvas post this image was made for — placed there when it lands. */
  place_in_document_id?: string | null
}

export const sendChatMessageStreaming = async (
  payload: ChatRequestPayload,
  onChunk: (chunk: {
    text?: string
    status?: string
    done?: boolean
    pending_action?: PendingAction
    skill_workspaces?: string[]
    history_id?: number
    document?: CanvasDocument
    campaign_saved?: CampaignSavedEvent
    asset_updated?: AssetUpdatedEvent
    image_job?: ImageJobEvent
    /** Home chat: this message asked for a new campaign; offer the campaign page (staff). */
    campaign_offer?: { pm_text: string; deck_text?: string | null }
    error?: string
  }) => void,
  signal?: AbortSignal
): Promise<void> => {
  const v2Payload = {
    message: payload.message,
    display_text: payload.display_text,
    session_id: payload.session_id,
    date_range: normalizeDateRange(payload.date_range),
    selected_platforms: payload.selected_platforms,
    conversation_history: payload.conversation_history,
    conversation_id: payload.conversation_id,
    ...(payload.images?.length ? { images: payload.images } : {}),
    ...(payload.image_names?.length ? { image_names: payload.image_names } : {}),
    ...(payload.documents?.length ? { documents: payload.documents } : {}),
    ...(payload.campaign_id
      ? {
          campaign_id: payload.campaign_id,
          start_date: payload.start_date,
          end_date: payload.end_date,
        }
      : {}),
    ...(payload.workspace_hint ? { workspace_hint: payload.workspace_hint } : {}),
    ...(payload.document_context ? { document_context: payload.document_context } : {}),
    ...(payload.asset_context ? { asset_context: payload.asset_context } : {}),
    ...(payload.edit_target_asset_id ? { edit_target_asset_id: payload.edit_target_asset_id } : {}),
    ...(payload.campaign_page_id ? { campaign_page_id: payload.campaign_page_id } : {}),
    ...(payload.no_track ? { no_track: true } : {}),
    ...(payload.confirm_save ? { confirm_save: true } : {}),
  }

  const response = await apiFetch('/api/chat/v2/stream', {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'X-Session-ID': payload.session_id || 'default',
    },
    body: JSON.stringify(v2Payload),
  })

  if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`)

  const reader = response.body?.getReader()
  if (!reader) throw new Error('No response body')

  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
    const messages = buffer.split('\n\n')
    buffer = messages.pop() ?? ''

    for (const msg of messages) {
      if (!msg.startsWith('data: ')) continue
      try {
        const parsed = JSON.parse(msg.slice(6))
        onChunk(parsed)
      } catch {
        // malformed SSE chunk — ignore
      }
    }
  }
}

export const fetchRecentConversations = async (
  sessionId: string,
  skill?: string,
  excludeSkill?: string
): Promise<RecentConversation[]> => {
  const qs = new URLSearchParams()
  if (skill) qs.set('skill', skill)
  if (excludeSkill) qs.set('exclude_skill', excludeSkill)
  const query = qs.toString()
  const url = query ? `/api/chat/v2/conversations?${query}` : '/api/chat/v2/conversations'
  const response = await apiFetch(url, {
    headers: { 'X-Session-ID': sessionId },
  })
  // Throw (rather than swallow to []) so callers can tell a load FAILURE from a
  // genuinely empty history and surface "couldn't load" instead of "no chats" (#13).
  if (!response.ok) throw new Error(`Failed to load conversations (${response.status})`)
  const data = await response.json()
  return data.conversations || []
}

export const deleteConversation = async (
  sessionId: string,
  conversationId: string
): Promise<boolean> => {
  try {
    const response = await apiFetch(`/api/chat/v2/conversations/${conversationId}`, {
      method: 'DELETE',
      headers: { 'X-Session-ID': sessionId },
    })
    if (!response.ok) return false
    const data = await response.json()
    return data.success === true
  } catch {
    return false
  }
}

export const renameConversation = async (
  sessionId: string,
  conversationId: string,
  title: string
): Promise<boolean> => {
  try {
    const response = await apiFetch(`/api/chat/v2/conversations/${conversationId}/title`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Session-ID': sessionId },
      body: JSON.stringify({ title }),
    })
    if (!response.ok) return false
    const data = await response.json()
    return data.success === true
  } catch {
    return false
  }
}

export const pinConversation = async (
  sessionId: string,
  conversationId: string
): Promise<boolean | null> => {
  try {
    const response = await apiFetch(`/api/chat/v2/conversations/${conversationId}/pin`, {
      method: 'PATCH',
      headers: { 'X-Session-ID': sessionId },
    })
    if (!response.ok) return null
    const data = await response.json()
    return data.is_pinned as boolean
  } catch {
    return null
  }
}

export const transcribeAudio = async (
  sessionId: string,
  audioBlob: Blob,
  mimeType: string
): Promise<string> => {
  const formData = new FormData()
  const ext = mimeType.includes('webm') ? 'webm' : mimeType.includes('ogg') ? 'ogg' : 'wav'
  formData.append('audio', audioBlob, `recording.${ext}`)
  const response = await apiFetch('/api/chat/v2/transcribe', {
    method: 'POST',
    headers: { 'X-Session-ID': sessionId },
    body: formData,
  })
  if (!response.ok) throw new Error(`Transcription failed: ${response.status}`)
  const data = await response.json()
  return data.transcript as string
}

// --- Message feedback (thumbs up/down) --------------------------------------

/** Issue categories for the thumbs-down modal. Keys mirror FEEDBACK_CATEGORIES_DOWN in
 *  the backend (routes/chat.py); labels are what the user sees. */
export const FEEDBACK_CATEGORIES: { key: string; label: string }[] = [
  { key: 'wrong_data', label: 'Wrong or missing data' },
  { key: 'wrong_account', label: 'Wrong account or platform' },
  { key: 'didnt_follow', label: "Didn't do what I asked" },
  { key: 'bad_recommendation', label: 'Bad recommendation' },
  { key: 'formatting', label: 'Formatting or too long' },
  { key: 'slow_or_error', label: 'Slow, stuck, or errored' },
  { key: 'other', label: 'Other' },
]

/** ...and for a thumbs up. Keys mirror FEEDBACK_CATEGORIES_UP. Deliberately a separate
 *  list: the backend rejects a down reason filed against an up vote, and Pulse reports the
 *  two apart so "what worked" never lands in the issue table. */
export const FEEDBACK_CATEGORIES_UP: { key: string; label: string }[] = [
  { key: 'accurate_data', label: 'Got the numbers right' },
  { key: 'useful_recommendation', label: 'Good recommendation' },
  { key: 'did_what_i_asked', label: 'Did what I asked' },
  { key: 'well_written', label: 'Well written, ready to use' },
  { key: 'saved_time', label: 'Saved me time' },
  { key: 'other_good', label: 'Something else' },
]

/** Record (or update) a thumbs vote on one assistant message. Called twice on a
 *  thumbs-down: immediately with the rating, then again with category/details if
 *  the user fills in the modal — the backend upserts onto the same row. */
export const submitChatFeedback = async (
  sessionId: string,
  chatHistoryId: number,
  rating: 1 | -1,
  category?: string,
  details?: string
): Promise<void> => {
  const response = await apiFetch('/api/chat/v2/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Session-ID': sessionId },
    body: JSON.stringify({
      chat_history_id: chatHistoryId,
      rating,
      ...(category ? { category } : {}),
      ...(details ? { details } : {}),
    }),
  })
  if (!response.ok) throw new Error(`Feedback failed (${response.status})`)
}

/** Session feedback score: -1 Bad, 0 Fine, 1 Good. */
export type SessionFeedbackScore = -1 | 0 | 1

/** Replies needed before the session strip is worth showing. The server enforces this;
 *  the copy here only avoids a pointless request on every early turn. */
export const SESSION_FEEDBACK_MIN_TURNS = 5

/** Ask the server whether to show the "how is Mia doing in this session?" strip, and claim
 *  the slot if it says yes. The server owns every rule (session length, one per
 *  conversation, the per-person cooldown) so clearing site data cannot buy a second prompt,
 *  and so a prompt nobody answers is still counted. */
export const askSessionFeedback = async (
  sessionId: string,
  conversationId: string,
  assistantTurns: number
): Promise<number | null> => {
  const response = await apiFetch('/api/chat/v2/session-feedback/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Session-ID': sessionId },
    body: JSON.stringify({ conversation_id: conversationId, assistant_turns: assistantTurns }),
  })
  if (!response.ok) return null
  const data = await response.json()
  return data?.ask && typeof data.prompt_id === 'number' ? data.prompt_id : null
}

/** Record the click, and the comment that may follow it. Called twice in the usual flow, so
 *  the score survives a comment box the person closes without typing. */
export const submitSessionFeedback = async (
  sessionId: string,
  promptId: number,
  payload: { score?: SessionFeedbackScore; comment?: string; dismissed?: boolean }
): Promise<void> => {
  await apiFetch('/api/chat/v2/session-feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Session-ID': sessionId },
    body: JSON.stringify({ prompt_id: promptId, ...payload }),
  })
}

export const fetchConversationMessages = async (
  sessionId: string,
  conversationId: string
): Promise<ChatHistoryMessage[]> => {
  const response = await apiFetch(`/api/chat/v2/conversations/${conversationId}`, {
    headers: { 'X-Session-ID': sessionId },
  })
  // Throw on failure so opening a past conversation shows "couldn't load"
  // rather than a blank thread that looks like an empty conversation (#13).
  if (!response.ok) throw new Error(`Failed to load conversation (${response.status})`)
  const data = await response.json()
  return data.messages || []
}

// --- Canvas documents -------------------------------------------------------

/** Latest version of each canvas document in a conversation (loads the pane on open). */
export const fetchCanvasDocuments = async (
  sessionId: string,
  conversationId: string
): Promise<CanvasDocument[]> => {
  const response = await apiFetch(`/api/chat/v2/documents/${conversationId}`, {
    headers: { 'X-Session-ID': sessionId },
  })
  if (!response.ok) throw new Error(`Failed to load canvas documents (${response.status})`)
  const data = await response.json()
  return (data.documents || []) as CanvasDocument[]
}

/** Full version history for one document (newest first) — undo / diff view. */
export const fetchDocumentVersions = async (
  sessionId: string,
  conversationId: string,
  documentId: string
): Promise<CanvasDocument[]> => {
  const response = await apiFetch(
    `/api/chat/v2/documents/${conversationId}/${documentId}/versions`,
    { headers: { 'X-Session-ID': sessionId } }
  )
  if (!response.ok) throw new Error(`Failed to load versions (${response.status})`)
  const data = await response.json()
  // Backend returns rows without `id`; fold the documentId back in for a uniform shape.
  return ((data.versions || []) as Omit<CanvasDocument, 'id'>[]).map((v) => ({
    ...v,
    id: documentId,
  }))
}

/** Upload an image into a canvas document's media slot → its public URL. */
export const uploadCanvasDocumentMedia = async (
  sessionId: string,
  documentId: string,
  conversationId: string,
  file: File
): Promise<string> => {
  const form = new FormData()
  form.append('conversation_id', conversationId)
  form.append('file', file)
  const response = await apiFetch(`/api/chat/v2/documents/${documentId}/media`, {
    method: 'POST',
    headers: { 'X-Session-ID': sessionId },
    body: form,
  })
  if (!response.ok) {
    // Surface the backend's reason ("Video too large (max 100 MB)", "Only image or
    // video uploads are supported") — the caller shows it in a toast.
    let detail = ''
    try {
      detail = ((await response.json()) as { detail?: string })?.detail ?? ''
    } catch {
      /* non-JSON error body */
    }
    throw new Error(detail || `Failed to upload media (${response.status})`)
  }
  const data = await response.json()
  return data.url as string
}

/** Persist the user's own edit to a canvas document as a new version. */
export const saveDocumentEdit = async (
  sessionId: string,
  documentId: string,
  payload: { conversation_id: string; content: string; title?: string; doc_type?: string }
): Promise<{ success: boolean; version?: number; error?: string }> => {
  const response = await apiFetch(`/api/chat/v2/documents/${documentId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-Session-ID': sessionId },
    body: JSON.stringify(payload),
  })
  if (!response.ok) throw new Error(`Failed to save document (${response.status})`)
  return response.json()
}

// --- Words on the picture of a post (8 Oct 2026) -----------------------------
// The in-app side of the backend's services/picture_words: the words are a layer over the
// post's clean photo, drawn with the same templates as on WhatsApp.

export type PictureWordsStyle = 'band' | 'event' | 'quote' | 'tag' | 'badge' | 'list' | 'note' | 'frame'
export type PictureWordsPosition = 'top' | 'middle' | 'bottom' | 'auto'

export interface PictureWords {
  style: PictureWordsStyle
  headline: string
  kicker: string
  sub: string
  items: string[]
  position: PictureWordsPosition
  font: string
  text: string
  panel: string
  accent: string
  size: 's' | 'm' | 'l'
  logo: boolean
  /** The post as the business's design system drew it ({html, v, layout, said}), or {placed: true} when they
   *  placed the words themselves. Sent back untouched so an edit changes only what they changed. */
  design?: Record<string, unknown>
}

export interface DocumentWordsInfo {
  words: PictureWords | null
  clean_media_url: string | null
  media_url: string | null
  look: { panel?: string | null; text?: string | null; accent?: string | null; font?: string | null }
  brand_font: string | null
  fonts: string[]
  personal: boolean
  /** Their design system is on and built: Mia can lay the words out from their brand. */
  can_design?: boolean
  /** This post is laid out by the design system (not placed by hand in this editor). */
  designed?: boolean
  /** Where new words should start: never over a face or the subject (backend choose_position). */
  suggested_position?: 'top' | 'bottom'
}

export const fetchDocumentWords = async (
  sessionId: string,
  documentId: string
): Promise<DocumentWordsInfo> => {
  const response = await apiFetch(`/api/chat/v2/documents/${documentId}/words`, {
    headers: { 'X-Session-ID': sessionId },
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data.success === false) throw new Error(data.error || 'Could not load the words')
  return data as DocumentWordsInfo
}

export const draftDocumentWords = async (
  sessionId: string,
  documentId: string,
  conversationId: string | null
): Promise<PictureWords> => {
  const response = await apiFetch(`/api/chat/v2/documents/${documentId}/words/draft`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Session-ID': sessionId },
    body: JSON.stringify({ conversation_id: conversationId }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data.success === false) throw new Error(data.error || 'No words came back')
  return data.words as PictureWords
}

export const saveDocumentWords = async (
  sessionId: string,
  documentId: string,
  conversationId: string | null,
  words: PictureWords | null,
  classic = false
): Promise<{ media_url: string; version: number; font_missing?: string | null; font?: string | null; designed?: boolean }> => {
  const response = await apiFetch(`/api/chat/v2/documents/${documentId}/words`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-Session-ID': sessionId },
    body: JSON.stringify({ conversation_id: conversationId, words, classic }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data.success === false) throw new Error(data.error || 'Could not save the words')
  return data
}
