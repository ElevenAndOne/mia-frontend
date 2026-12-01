import { Spinner } from '../../../components/spinner'
import { ChatMarkdown } from '../../../components/chat-markdown'
import type { GoldInsightsResponse } from '../services/gold-service'
import { StructuredReport } from './gold-report/structured-report'

interface CurrentGoldReportProps {
  data: GoldInsightsResponse
  triggerRefresh: () => void
  isRefreshing: boolean
  refreshError: string | null
}

const formatDaysAgo = (isoString: string): string => {
  const then = new Date(isoString)
  const now = new Date()
  const diffMs = now.getTime() - then.getTime()
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24))
  if (diffDays === 0) return 'today'
  if (diffDays === 1) return '1 day ago'
  return `${diffDays} days ago`
}

export function CurrentGoldReport({
  data,
  triggerRefresh,
  isRefreshing,
  refreshError,
}: CurrentGoldReportProps) {
  // Same page, same schema — the organic tier just names itself honestly.
  const isOrganic = data?.report_type === 'organic'
  // "Creative Intelligence Report" is what the report calls itself; "ML Prediction"
  // is the jargon its content is written to avoid.
  const reportTitle = isOrganic ? 'Organic Performance Report' : 'Creative Intelligence Report'
  // Say why, so an organic report reads as a match to the client's data rather
  // than a downgrade or a bug.
  const reportSubtitle = isOrganic
    ? 'Based on your social activity, because this workspace has no ad spend to model. The Creative Intelligence Report is built from paid campaigns once this workspace runs them.'
    : undefined

  const refreshLabel = {
    no_data: 'Analyse now',
    completed: 'Re-analyse',
    failed: 'Retry now',
    running: '',
    triggered: '',
  }[data.status]
  const refreshAction = (
    <div>
      <button
        type="button"
        onClick={triggerRefresh}
        disabled={isRefreshing}
        className="paragraph-xs text-tertiary underline hover:text-secondary disabled:opacity-50"
      >
        {isRefreshing ? 'Requesting...' : refreshLabel}
      </button>
      {refreshError && (
        <p role="alert" className="mt-1 paragraph-sm text-error">
          {refreshError}
        </p>
      )}
    </div>
  )

  return (
    <>
      {data.status === 'triggered' && (
        <div className="bg-secondary border border-utility-warning-300 rounded-lg p-6 flex items-center gap-4">
          <Spinner size="md" variant="primary" />
          <div>
            <p className="paragraph-md text-secondary">
              Analysis started — we're crunching your data now.
            </p>
            <p className="paragraph-xs text-tertiary mt-1">
              This usually takes a few minutes. We'll email you when it's ready.
            </p>
          </div>
        </div>
      )}

      {data.status === 'no_data' && (
        <div className="bg-secondary border border-secondary rounded-lg p-6">
          <p className="paragraph-md text-secondary">
            Your deep analysis is being prepared. Check back soon.
          </p>
          <div className="mt-3">{refreshAction}</div>
        </div>
      )}

      {data.status === 'running' && (
        <div className="bg-secondary border border-secondary rounded-lg p-6 flex items-center gap-4">
          <Spinner size="md" variant="primary" />
          <p className="paragraph-md text-secondary">Analysis in progress...</p>
        </div>
      )}

      {data.status === 'completed' && (
        <div>
          {data.refresh_in_progress && (
            <div className="flex items-center gap-2 mb-4">
              <Spinner size="sm" variant="primary" />
              <p className="paragraph-xs text-tertiary">
                Re-analysis in progress — this report will update automatically.
              </p>
            </div>
          )}

          {data.report ? (
            <StructuredReport
              report={data.report}
              title={reportTitle}
              subtitle={reportSubtitle}
              topPosts={data.top_posts ?? []}
              campaignEvidence={data.campaign_evidence}
              analysis={data.analysis}
              summary={data.summary}
            />
          ) : (
            // Fallback: structured rendition is still being built server-side
            // (or this report predates it) — show the raw markdown report.
            <div className="bg-secondary border border-secondary rounded-lg p-6">
              <h2 className="label-bg text-primary mb-4 flex items-center gap-2">
                <svg
                  className="w-5 h-5 text-utility-warning-600"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path d="M10 2L12.39 7.26L18 8.27L14 12.14L14.76 18L10 15.27L5.24 18L6 12.14L2 8.27L7.61 7.26L10 2Z" />
                </svg>
                {reportTitle}
              </h2>
              <ChatMarkdown
                content={data.summary ?? ''}
                className="paragraph-md text-secondary leading-relaxed"
              />
            </div>
          )}

          <div className="flex flex-wrap items-start justify-between gap-2 mt-6 pt-4 border-t border-tertiary">
            {data.created_at && (
              <p className="paragraph-xs text-tertiary">
                Last analysed: {formatDaysAgo(data.created_at)}
              </p>
            )}
            {refreshAction}
          </div>
        </div>
      )}

      {data.status === 'failed' && (
        <div className="bg-warning-primary border border-warning-subtle rounded-lg p-6">
          <p className="paragraph-md text-warning">Analysis failed. Will retry automatically.</p>
          {data.failure_reason && (
            <p className="paragraph-xs text-tertiary mt-2">{data.failure_reason}</p>
          )}
          <div className="mt-3">{refreshAction}</div>
        </div>
      )}
    </>
  )
}
