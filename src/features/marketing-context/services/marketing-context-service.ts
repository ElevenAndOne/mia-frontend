import { apiFetch } from '../../../utils/api'
import type {
  BrandGuideExtracted,
  GenerateResult,
  MarketingContext,
  UploadResult,
  WebsiteScan,
} from '../types'

// The session goes in the X-Session-ID header, never the address (logs, history): audit item 10, 10 Dec 2026.
function tenantQuery(tenantId?: string | null): string {
  return tenantId ? `?tenant_id=${encodeURIComponent(tenantId)}` : ''
}

export async function fetchMarketingContext(
  sessionId: string,
  tenantId?: string | null
): Promise<MarketingContext | null> {
  const response = await apiFetch(
    `/api/marketing-context${tenantQuery(tenantId)}`,
    { headers: { 'X-Session-ID': sessionId } }
  )
  // Throw so the caller can warn the user instead of silently showing no brand
  // context (a 200 with an empty body is the real "nothing set yet" case) (#13).
  if (!response.ok) throw new Error(`Failed to load marketing context (${response.status})`)
  return response.json()
}

export async function uploadBrandGuide(
  sessionId: string,
  file: File,
  tenantId?: string | null
): Promise<UploadResult> {
  const formData = new FormData()
  formData.append('file', file)

  const response = await apiFetch(
    `/api/marketing-context/upload-brand-guide${tenantQuery(tenantId)}`,
    { method: 'POST', body: formData, headers: { 'X-Session-ID': sessionId } }
  )

  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: 'Upload failed' }))
    throw new Error(err.detail || 'Upload failed')
  }

  return response.json()
}

export async function generateBrandGuideFromWebsite(
  sessionId: string,
  websiteUrl: string,
  tenantId?: string | null
): Promise<GenerateResult> {
  const response = await apiFetch('/api/marketing-context/generate-from-website', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      session_id: sessionId,
      website_url: websiteUrl,
      tenant_id: tenantId ?? null,
    }),
  })
  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: 'Generation failed' }))
    throw new Error(err.detail || 'Generation failed')
  }
  return response.json()
}

export async function saveBrandGuideExtraction(
  sessionId: string,
  filename: string,
  brandGuideRaw: string,
  extracted: BrandGuideExtracted,
  tenantId?: string | null
): Promise<void> {
  const response = await apiFetch('/api/marketing-context/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      session_id: sessionId,
      brand_guide_filename: filename,
      brand_guide_raw: brandGuideRaw,
      brand_guide_extracted: extracted,
      tenant_id: tenantId ?? null,
    }),
  })
  if (!response.ok) throw new Error('Failed to save brand guide')
}

export async function saveManualOverrides(
  sessionId: string,
  overrides: Partial<BrandGuideExtracted>,
  tenantId?: string | null
): Promise<void> {
  const response = await apiFetch('/api/marketing-context/overrides', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ session_id: sessionId, overrides, tenant_id: tenantId ?? null }),
  })
  if (!response.ok) throw new Error('Failed to save overrides')
}

export async function refreshPlatformSnapshot(sessionId: string): Promise<void> {
  const response = await apiFetch(
    `/api/marketing-context/refresh-snapshot`,
    { method: 'POST', headers: { 'X-Session-ID': sessionId } }
  )
  if (!response.ok) throw new Error('Snapshot refresh failed')
}

export async function findCompetitors(
  sessionId: string,
  tenantId?: string | null
): Promise<string[]> {
  const response = await apiFetch(
    `/api/marketing-context/find-competitors${tenantQuery(tenantId)}`,
    { method: 'POST', headers: { 'X-Session-ID': sessionId } }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: 'Search failed' }))
    throw new Error(err.detail || 'Search failed')
  }
  const data = await response.json()
  return data.competitors ?? []
}

// Message feedback moved to submitChatFeedback in features/chat/services/chat-service.ts
// (per-message chat_feedback rows, Jul 2026). The old /api/marketing-context/feedback
// endpoint remains for legacy skill_feedback_log data, which skill-notes counts still read.

/** Commit the pending website-generated brand guide so Mia uses it right away (Basic flow). */
export async function commitPendingBrandGuide(
  sessionId: string,
  tenantId?: string | null
): Promise<void> {
  const params = new URLSearchParams({ session_id: sessionId })
  if (tenantId) params.set('tenant_id', tenantId)
  const response = await apiFetch(`/api/marketing-context/commit-pending?${params.toString()}`, {
    method: 'POST',
  })
  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: 'Could not save the brand guide' }))
    throw new Error(err.detail || 'Could not save the brand guide')
  }
}

/**
 * Basic "Mia, read my website": voice + colours + fonts + logo + look in one call. The backend
 * saves the URL on the workspace, commits the brand guide and applies the Brand Kit. Slow
 * (20-60s) — show progress.
 */
export async function readWebsite(
  sessionId: string,
  websiteUrl: string,
  tenantId?: string | null
): Promise<WebsiteScan> {
  const response = await apiFetch('/api/marketing-context/read-website', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      session_id: sessionId,
      website_url: websiteUrl,
      tenant_id: tenantId ?? null,
    }),
  })
  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: "Mia couldn't read that website" }))
    throw new Error(err.detail || "Mia couldn't read that website")
  }
  const data = (await response.json()) as { success: boolean; website_scan: WebsiteScan }
  return data.website_scan
}
