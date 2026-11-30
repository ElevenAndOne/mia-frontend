import { apiFetch, safeJson } from '../../../utils/api'
import type {
  GoldAnalysisPayload,
  GoldCampaignEvidence,
  GoldTopPost,
  StructuredGoldReport,
} from '../components/gold-report/types'

export interface GoldInsightsResponse {
  success: boolean
  job_id?: number
  status: 'no_data' | 'triggered' | 'running' | 'completed' | 'failed'
  summary: string | null
  // Structured rendition for the designed report page; null while the backend
  // builds it in the background (fall back to the markdown summary).
  report?: StructuredGoldReport | null
  // Which tier produced the report: paid ML analysis, or the organic
  // performance pipeline for workspaces with no usable paid data.
  report_type?: 'ml' | 'organic'
  // Organic tier: the real posts behind the report's numbers, with permalinks.
  top_posts?: GoldTopPost[]
  // Paid tier: real campaign metrics from the ad platforms (24h cache, so null
  // on the very first view while the background refresh runs).
  campaign_evidence?: GoldCampaignEvidence | null
  // Paid tier: the pipeline's typed payload — measured creative findings and
  // feed diagnostics (stale_feeds). null when the result predates it.
  analysis?: GoldAnalysisPayload | null
  created_at: string | null
  job_status: string | null
  failure_reason: string | null
  refresh_in_progress?: boolean
}

export interface GoldArchivedReport {
  job_id: number
  created_at: string
  summary: string | null
  report: Pick<StructuredGoldReport, 'competitor_landscape'> | null
  analysis: GoldAnalysisPayload
}

interface GoldHistoryPage {
  analyses: GoldArchivedReport[]
  next_offset: number | null
}

async function postGold<T>(
  path: string,
  sessionId: string,
  tenantId?: string,
  signal?: AbortSignal
): Promise<T> {
  const response = await apiFetch(`/api/gold-insights/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Session-ID': sessionId },
    body: JSON.stringify({ session_id: sessionId, tenant_id: tenantId }),
    signal,
  })
  if (!response.ok) {
    const body = await safeJson<{ detail?: unknown } | null>(response, null)
    throw new Error(
      typeof body?.detail === 'string' ? body.detail : `HTTP error! status: ${response.status}`
    )
  }
  return response.json()
}

export const fetchGoldInsights = (sessionId: string, tenantId?: string) =>
  postGold<GoldInsightsResponse>('', sessionId, tenantId)

export const triggerGoldRefresh = (sessionId: string, tenantId?: string) =>
  postGold<{ status: 'triggered' }>('refresh', sessionId, tenantId)

export const fetchGoldHistory = (
  sessionId: string,
  tenantId: string | undefined,
  offset: number,
  signal: AbortSignal
) => postGold<GoldHistoryPage>(`history?limit=10&offset=${offset}`, sessionId, tenantId, signal)
