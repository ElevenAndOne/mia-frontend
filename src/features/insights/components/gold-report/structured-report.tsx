import { ReportSection } from './report-section'
import { ReportHeader } from './report-header'
import { useRef, useState } from 'react'
import { ChatMarkdown } from '../../../../components/chat-markdown'
import { ActionRecommendationRows } from './action-recommendations'
import { AtAGlance } from './at-a-glance'
import { CampaignEvidence } from './campaign-evidence'
import { CompetitorLandscape } from './competitor-landscape'
import { ExecSummary } from './exec-summary'
import { CollapsibleRow } from './collapsible-row'
import { DeliverableRows, InsightRows, RecommendationRows } from './report-rows'
import { TopPosts } from './top-posts'
import { CreativeFindings } from './creative-findings'
import { MeasuredDrivers } from './measured-drivers'
import { shownCreativeFindings } from './section-rows'
import { StaleFeedsBanner } from './stale-feeds-banner'
import type {
  GoldAnalysisPayload,
  GoldCampaignEvidence,
  GoldTopPost,
  StructuredGoldReport,
} from './types'
import './gold-report.css'

interface StructuredReportProps {
  report: Partial<StructuredGoldReport>
  /** Heading — swaps for the organic tier. */
  title?: string
  /** One line explaining why this tier, so an organic report doesn't read as a
   *  downgrade or a bug when a client expected ML predictions. */
  subtitle?: string
  /** Organic tier: real posts behind the numbers. */
  topPosts?: GoldTopPost[]
  /** Paid tier: real campaign metrics from the ad platforms. */
  campaignEvidence?: GoldCampaignEvidence | null
  /** Paid tier: the pipeline's typed payload (measured creative findings, stale feeds). */
  analysis?: GoldAnalysisPayload | null
  /** The whole written report (markdown) — shown in full under "Full summary". */
  summary?: string | null
  archiveLabel?: string
}

/**
 * The designed report (Figma: MIA-Gold-Data), structured as an inverted
 * pyramid: the numbers and the actions read in about a minute, and every
 * long-form section is a disclosure row that opens in place. Nothing is
 * removed — "Expand all" reveals the whole report for a full read or print.
 *
 * Both tiers render through here; only the evidence section differs (linked
 * posts for organic, campaign metrics for paid), because both produce the
 * same report JSON.
 */
export const StructuredReport = ({
  report,
  title = 'Creative Intelligence Report',
  subtitle,
  topPosts = [],
  campaignEvidence,
  analysis,
  summary,
  archiveLabel,
}: StructuredReportProps) => {
  const {
    executive_summary,
    insights = [],
    recommendations = [],
    deliverables = [],
    email_digest,
  } = report
  const competitorLandscape = report.competitor_landscape
  const competitorChanges = analysis?.competitor_findings ?? []
  const [expandAll, setExpandAll] = useState<boolean | undefined>(undefined)
  const staleFeeds = analysis?.diagnostics?.stale_feeds ?? []
  const creativeFindings = shownCreativeFindings(analysis?.creative_findings ?? [])
  const measuredDrivers = analysis?.structured_recommendations ?? []
  // The report's own recommendations when the pipeline sent them; the LLM re-parse only
  // for reports that predate them.
  const actionRecs = analysis?.action_recommendations ?? []
  // "Read the full summary" from the at-a-glance card: open the full report and go to it.
  const fullSummaryRef = useRef<HTMLElement>(null)
  const [fullSummaryOpen, setFullSummaryOpen] = useState(archiveLabel ? 1 : 0)
  const openFullSummary = () => {
    setFullSummaryOpen((n) => n + 1)
    fullSummaryRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    })
  }

  return (
    <div className="gold-report space-y-7">
      <ReportHeader
        title={archiveLabel ?? title}
        subtitle={subtitle}
        expanded={Boolean(expandAll)}
        toggleExpandAll={() => setExpandAll((value) => !value)}
      />

      <StaleFeedsBanner feeds={staleFeeds} />

      {email_digest ? (
        <AtAGlance digest={email_digest} onReadFull={openFullSummary} />
      ) : executive_summary ? (
        <ExecSummary summary={executive_summary} />
      ) : null}

      {actionRecs.length > 0 ? (
        <ReportSection label="Do this next" count={actionRecs.length}>
          <ActionRecommendationRows
            recommendations={actionRecs}
            currency={analysis?.diagnostics?.currency_iso}
            forceOpen={expandAll}
          />
        </ReportSection>
      ) : (
        recommendations.length > 0 && (
          <ReportSection label="Do this next" count={recommendations.length}>
            <RecommendationRows recommendations={recommendations} forceOpen={expandAll} />
          </ReportSection>
        )
      )}

      {topPosts.length > 0 && (
        <ReportSection label="The posts behind the numbers">
          <TopPosts posts={topPosts} />
        </ReportSection>
      )}

      {campaignEvidence && campaignEvidence.campaigns.length > 0 && (
        <ReportSection label="The campaigns behind the numbers">
          <CampaignEvidence evidence={campaignEvidence} />
        </ReportSection>
      )}

      {measuredDrivers.length > 0 && (
        // Each card carries its own count: the rows split by unit across up to three cards.
        <ReportSection label="The numbers behind the ranking">
          <MeasuredDrivers rows={measuredDrivers} />
        </ReportSection>
      )}

      {creativeFindings.length > 0 && (
        <ReportSection label="What your own ads show" count={creativeFindings.length}>
          <CreativeFindings
            findings={creativeFindings}
            currency={analysis?.diagnostics?.currency_iso}
          />
        </ReportSection>
      )}

      {(competitorLandscape?.brands?.length || competitorChanges.length > 0) && (
        <ReportSection
          label="What your competitors are saying"
          count={competitorLandscape?.brands?.length || undefined}
        >
          <CompetitorLandscape landscape={competitorLandscape} changes={competitorChanges} />
        </ReportSection>
      )}

      {insights.length > 0 && (
        <ReportSection label="What's driving performance" count={insights.length}>
          <InsightRows insights={insights} forceOpen={expandAll} />
        </ReportSection>
      )}

      {deliverables.length > 0 && (
        <ReportSection label="Content to make" count={deliverables.length}>
          <DeliverableRows deliverables={deliverables} forceOpen={expandAll} />
        </ReportSection>
      )}

      {(email_digest || (archiveLabel && summary)) && (
        <ReportSection label="Full summary" sectionRef={fullSummaryRef}>
          <div className="gr-card overflow-hidden">
            <CollapsibleRow
              title="Read the full written report"
              forceOpen={expandAll}
              openSignal={fullSummaryOpen}
            >
              {summary ? (
                <ChatMarkdown
                  content={summary}
                  className="paragraph-sm text-secondary leading-relaxed"
                />
              ) : executive_summary ? (
                <ExecSummary summary={executive_summary} showNextSteps={false} />
              ) : null}
            </CollapsibleRow>
          </div>
        </ReportSection>
      )}
    </div>
  )
}
