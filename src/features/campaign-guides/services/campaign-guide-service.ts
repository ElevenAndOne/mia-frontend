import { apiFetch } from '../../../utils/api'
import type { CampaignGuide, CampaignGuideExtracted, CampaignUploadResult } from '../types'

// The session goes in the X-Session-ID header, never the address (logs, history): audit item 10, 10 Dec 2026.
function tenantQuery(tenantId?: string | null): string {
  return tenantId ? `?tenant_id=${encodeURIComponent(tenantId)}` : ''
}

export async function uploadCampaignGuide(
  sessionId: string,
  file: File,
  tenantId?: string | null
): Promise<CampaignUploadResult> {
  const formData = new FormData()
  formData.append('file', file)

  const response = await apiFetch(
    `/api/campaign-guides/upload${tenantQuery(tenantId)}`,
    { method: 'POST', body: formData, headers: { 'X-Session-ID': sessionId } }
  )

  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: 'Upload failed' }))
    throw new Error(err.detail || 'Upload failed')
  }

  return response.json()
}

export async function saveCampaignGuide(
  sessionId: string,
  filename: string,
  rawText: string,
  extractedData: CampaignGuideExtracted,
  tenantId?: string | null
): Promise<CampaignGuide> {
  const response = await apiFetch('/api/campaign-guides/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      session_id: sessionId,
      filename,
      raw_text: rawText,
      extracted_data: extractedData,
      tenant_id: tenantId ?? null,
    }),
  })

  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: 'Save failed' }))
    throw new Error(err.detail || 'Save failed')
  }

  const data = await response.json()
  return data.guide
}

export async function fetchCampaignGuides(
  sessionId: string,
  tenantId?: string | null
): Promise<CampaignGuide[]> {
  const response = await apiFetch(
    `/api/campaign-guides${tenantQuery(tenantId)}`,
    { headers: { 'X-Session-ID': sessionId } }
  )
  // Throw so a failed load surfaces instead of looking like an empty guides
  // library, and a focus-refresh failure keeps the existing list (#13).
  if (!response.ok) throw new Error(`Failed to load campaign guides (${response.status})`)
  const data = await response.json()
  return data.guides ?? []
}

export async function deleteCampaignGuide(
  sessionId: string,
  guideId: string,
  tenantId?: string | null
): Promise<void> {
  const response = await apiFetch(
    `/api/campaign-guides/${guideId}${tenantQuery(tenantId)}`,
    { method: 'DELETE', headers: { 'X-Session-ID': sessionId } }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: 'Delete failed' }))
    throw new Error(err.detail || 'Delete failed')
  }
}
