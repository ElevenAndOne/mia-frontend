import { useEffect } from 'react'
import { useSession } from '../../../contexts/session-context'
import { TopBar } from '../../../components/top-bar'
import { Spinner } from '../../../components/spinner'
import { CurrentGoldReport } from '../components/current-gold-report'
import { GoldHistoryPicker } from '../components/gold-history-picker'
import { useGoldHistory } from '../hooks/use-gold-history'
import { useGoldInsights } from '../hooks/use-gold-insights'
import { StructuredReport } from '../components/gold-report/structured-report'
import { StorageKey } from '../../../constants/storage-keys'
import { trackEvent } from '../../../utils/tracking'

interface PredictInsightsProps {
  onBack?: () => void
}

interface WorkspaceInsightsProps extends PredictInsightsProps {
  sessionId: string | null
  tenantId?: string
}

const WorkspaceInsights = ({ onBack, sessionId, tenantId }: WorkspaceInsightsProps) => {
  const { data, isLoading, error, refresh, triggerRefresh, isRefreshing, refreshError } =
    useGoldInsights(sessionId, tenantId)
  const { selected, selectedLabel, ...historyPicker } = useGoldHistory(
    sessionId,
    tenantId,
    data?.job_id
  )
  // Track page visit + mark report as "seen" so homepage stops pulsing gold
  useEffect(() => {
    if (sessionId) {
      trackEvent(sessionId, 'page_visit', 'strategise')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (data?.status === 'completed' && data.created_at) {
      localStorage.setItem(`${StorageKey.STRATEGISE_SEEN_PREFIX}${data.created_at}`, 'true')
      if (sessionId) {
        trackEvent(sessionId, 'strategise_view', 'strategise', {
          status: data.status,
        })
      }
    }
  }, [data?.status, data?.created_at, sessionId])

  return (
    <div className="w-full h-full relative flex flex-col bg-primary">
      <TopBar
        title="Strategise"
        onBack={onBack}
        className="relative z-20 border-b border-tertiary"
      />

      <div className="flex-1 bg-primary p-6 safe-bottom overflow-y-auto">
        {isLoading && !selected && (
          <div className="flex flex-col items-center justify-center py-12 max-w-3xl mx-auto w-full">
            <Spinner size="lg" variant="primary" className="mb-4" />
            <p className="paragraph-sm text-tertiary">Loading your report...</p>
          </div>
        )}

        {error && !selected && (
          <div className="bg-error-primary border border-error-subtle rounded-lg p-4 max-w-3xl mx-auto w-full">
            <p className="paragraph-sm text-error">{error}</p>
            <button
              onClick={refresh}
              className="mt-3 px-4 py-2 bg-error-solid text-primary-onbrand rounded-lg subheading-md hover:bg-error-solid-hover"
            >
              Try Again
            </button>
          </div>
        )}

        {sessionId && (!isLoading || selected) && (
          <div
            className={`space-y-6 mx-auto w-full ${
              selected || (data?.status === 'completed' && data.report) ? 'max-w-5xl' : 'max-w-3xl'
            }`}
          >
            <GoldHistoryPicker {...historyPicker} />
            {selected ? (
              <StructuredReport
                key={selected.job_id}
                report={selected.report ?? {}}
                archiveLabel={selectedLabel}
                analysis={selected.analysis}
                summary={selected.summary}
              />
            ) : (
              !error &&
              data && (
                <CurrentGoldReport
                  data={data}
                  triggerRefresh={triggerRefresh}
                  isRefreshing={isRefreshing}
                  refreshError={refreshError}
                />
              )
            )}
          </div>
        )}
      </div>
    </div>
  )
}

const PredictInsights = (props: PredictInsightsProps) => {
  const { sessionId, activeWorkspace } = useSession()
  const tenantId = activeWorkspace?.tenant_id
  return (
    <WorkspaceInsights
      key={JSON.stringify([sessionId, tenantId])}
      {...props}
      sessionId={sessionId}
      tenantId={tenantId}
    />
  )
}

export default PredictInsights
