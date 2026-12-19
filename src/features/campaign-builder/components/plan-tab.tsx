import { isWordsNote, targetsToDecide, wordsToFix } from './steps'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSession } from '../../../contexts/session-context'
import { fetchPlaybooks } from '../api'
import { KpiPicker, kpiValue } from './kpi-picker'
import { JobWords } from './final-words'
import { AskMia, FactStrip, Fold, OneAtATime, PrimaryAction, TargetToSet, YourTurn, type TurnItem } from './your-turn'
import { leadWith } from './turn-order'
import { PART_ITEMS, type PlanPart } from './plan-parts'
import { FindingFix, type CardError } from './finding-fix'
import { Button } from '../../../components/button'
import type { BudgetChannel, BuildState, CreativeBrief, KpiGroup, KpiTarget, Plan, PlanAsset, PlanOp, PlanReview } from '../types'
import { Field } from './field'
import { WhereTheyStand } from './brief-tab'
import { LeadSourceLine } from './lead-source-line'
import { Card, Chip, NeedsYou, RunFailed, RunProgress, channelLabel, day, money, moneySign, num } from './parts'
import { WaitDone, WaitLine } from './wait-line'
import { DOING_WORDS, doingForRun, waitNuggets } from './wait'

// Plan tab (plan §8.2): the concept, one column per phase (budget, why, KPI targets with their
// basis), the jobs for the studio with their designer briefs and credits, then Approve.
// Edits save as you leave a field; the server re-prices and re-checks the plan.

interface Props {
  state: BuildState
  kpiGroups: KpiGroup[]
  kpiError?: string | null
  busy: string | null
  onEdit: (ops: PlanOp[], label?: string) => Promise<unknown> // label: what shows the spinner (default 'edit')
  onMakePlan: () => Promise<unknown>
  onApprove: (pastFindings?: boolean) => Promise<unknown>
  onWriteWords: (jobIds?: string[], rewrite?: boolean) => Promise<unknown>
  onSaveBrief: (fields: { playbook: string | null }) => Promise<unknown>
  onReprice: () => Promise<unknown>
  onKeepPlan?: () => Promise<unknown> // with Update the plan, when the brief changed under it
  // The step-by-step page shows one part at a time (docs2/CAMPAIGN_BUILDER_STEPS_PLAN_2026-10-20.md).
  part?: PlanPart
  onSkipQuestion?: (id: string) => Promise<unknown>
  onFinalCheck?: () => Promise<unknown>
  onFillTargets?: () => Promise<unknown>
  // A card Mia proposed for a finding is applied on the finding itself (finding-fix.tsx)
  onApplyChange?: (id: string) => Promise<unknown>
  onDropChange?: (id: string) => Promise<unknown>
  // a final-check finding fixed whole by Mia's server: one card for the whole job (finding-fix.tsx)
  onFixFinding?: (label: string, how?: string) => Promise<unknown>
  // every finding fixed in one go, then every card applied in one go (retest 24 Nov, E27)
  onFixAll?: () => Promise<unknown>
  onApplyAllFixes?: () => Promise<unknown>
  // an Apply, Not now or fix that failed ("apply:<card id>", "fix:<label>"): said on the finding it belongs to
  cardError?: CardError
}

export type { PlanPart }

// Mia is still working on the step: the same things that hold Approve back (planTurnItems' canApprove), so the step's
// button never leads while it can't be pressed (turn-order.ts)
function stillWorking(state: BuildState, busy: string | null) {
  return state.words_run?.status === 'running' || !!state.checking || busy === 'check' || (state.reading_answers ?? 0) > 0
}
const PART_FOLDS: Record<PlanPart, string[]> = {
  questions: ['idea'],
  targets: ['phases', 'stand'],
  jobs: ['phases', 'jobs'],
  words: ['jobs'],
  check: ['how'],
}

export function PlanTab({ state, kpiGroups, kpiError = null, busy, onEdit, onMakePlan, onKeepPlan, onApprove, onWriteWords, onSaveBrief,
  onReprice, part, onSkipQuestion, onFinalCheck, onFillTargets, onApplyChange, onDropChange, onFixFinding, onFixAll,
  onApplyAllFixes, cardError = null }: Props) {
  const [picking, setPicking] = useState<string | null>(null) // the phase whose KPI picker is open
  // by job id, so removing a job never opens its neighbour (review 2 Nov: keyed by place)
  const [openJobs, setOpenJobs] = useState<Set<string>>(() => new Set())
  // Detail sections: closed until wanted; a step opens the ones it is about.
  // Each step opens with only Your turn; its detail sections stay folded until wanted (L8).
  const [folds, setFolds] = useState<Set<string>>(() => new Set())
  const [lookOver, setLookOver] = useState(false) // Check & approve: the whole campaign behind one line
  // a BPO campaign is one list of work with no budget or targets (24 Nov): its phases fold isn't shown
  const bpo = state.campaign.client_type === 'bpo'
  const shows = (f: string) => !(bpo && f === 'phases') && (!part || part === 'check' || PART_FOLDS[part].includes(f))
  const needsSource = new Set(kpiGroups.flatMap((g) => g.kpis.filter((k) => k.needs_source).map((k) => k.kpi_key)))
  const run = state.plan_run
  const plan = state.plan
  const locked = !state.campaign.building

  // A short check-mark when the plan finishes, before the page shows what needs you (#18).
  const [finishFlash, setFinishFlash] = useState(false)
  const wasRunning = useRef(run?.status === 'running')
  useEffect(() => {
    const running = state.plan_run?.status === 'running'
    if (wasRunning.current && !running && state.plan) setFinishFlash(true)
    wasRunning.current = running
  }, [state.plan_run?.status, state.plan])
  // clear the flash on its own timer, keyed on the flash itself, so a re-render mid-flash (e.g. a refetch changing the
  // plan's identity) can't drop the timeout and leave the check-mark stuck on screen (review 17 Dec)
  useEffect(() => {
    if (!finishFlash) return
    const t = setTimeout(() => setFinishFlash(false), 1100)
    return () => clearTimeout(t)
  }, [finishFlash])

  if (run?.status === 'running')
    return (
      <RunProgress
        run={run}
        what="plan"
        wait={{ doing: doingForRun('plan', run), nuggets: waitNuggets(state), leadTips: ['Usually 10 to 20 minutes — you can leave the page; it keeps going.'] }}
      />
    )
  if (finishFlash && plan) return <WaitDone what="plan" />
  if (!plan) {
    if (run?.status === 'failed') return <RunFailed run={run} what="plan" busy={!!busy} onRetry={() => onMakePlan()} />
    return (
      <Card>
        <p className="paragraph-sm text-secondary">No plan yet. Check the brief, then press Make the plan.</p>
      </Card>
    )
  }

  const currency = state.campaign.currency
  const sp = plan.decisions.budget_split
  const split = sp?.value ?? {}
  const pmPhases = new Set(sp?.pm_phases ?? [])
  // "Show me" from Your turn: open the fold (and the job), then scroll to the item.
  const reveal = (id: string, fold?: string, jobIndex?: number) => {
    setLookOver(true) // on Check & approve the folds sit behind "Look over the whole campaign"
    if (fold) setFolds((f) => new Set(f).add(fold))
    const job = jobIndex != null ? plan.assets[jobIndex] : undefined
    if (job) setOpenJobs((o) => new Set(o).add(job.job_id ?? `${jobIndex}-${job.name}`))
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80)
  }
  const toggle = (f: string) => setFolds((o) => { const n = new Set(o); if (n.has(f)) n.delete(f); else n.add(f); return n })
  const targets = plan.decisions.kpi_targets
  const toSet = targets.filter((t) => t.value == null && !t.no_target)
  const flaggedJobs = plan.assets.filter(wordsToFix)
  const sc = plan.review?.scorecard
  return (
    <div className="flex flex-col gap-4">
      {run?.status === 'failed' ? <RunFailed run={run} what="plan" busy={!!busy} onRetry={() => onMakePlan()} /> : null}
      {locked && plan.moved_from_old_builder ? (
        <Card className="paragraph-sm text-primary">
          Moved from the old campaign builder on {day(plan.moved_from_old_builder.at)}.{' '}
          {plan.moved_from_old_builder.to_flex
            ? 'Its jobs are priced from the studio rate card: check their credits on the Studio tab, then send them to Flex.'
            : 'Its jobs were already made in ClickUp, so they stay there and aren’t sent to Flex. To add a job, ask Mia in the chat (“Add a job: …”); jobs you add from now on go to Flex from the Studio tab.'}
        </Card>
      ) : locked ? (
        <Card className="paragraph-sm text-primary">
          Approved{state.approved?.at ? ` ${day(state.approved.at)}` : ''}
          {state.approved?.by ? ` by ${state.approved.by}` : ''}. It goes live when you launch it, so nothing is tracked
          or counted before then. Next: send the jobs to Flex from the Studio tab.
        </Card>
      ) : (
        <YourTurn
          key={part}
          items={leadWith(part, planTurnItems({ state, plan, busy, onEdit, onApprove, onWriteWords, onReprice, reveal,
            onSkipQuestion, onFinalCheck, onFillTargets, onApplyChange, onDropChange, onFixFinding, onFixAll, onApplyAllFixes,
            cardError, part, onMakePlan, onKeepPlan })
            .filter((i) => !part || PART_ITEMS[part](i.key)), stillWorking(state, busy))}
        />
      )}
      {(part === 'questions' || part === 'check') && (plan.decisions.answered ?? []).some((q) => !q.answer) ? (
        // A skipped question's assumption is shown, so the PM sees what Mia decided for them (live test 21 Oct, gap 38).
        <Card className="flex flex-col gap-1">
          <h3 className="subheading-sm text-primary">Skipped, so Mia decides</h3>
          <ul className="flex flex-col gap-1">
            {(plan.decisions.answered ?? []).filter((q) => !q.answer).map((q, i) => (
              <li key={i} className="flex flex-wrap items-start justify-between gap-2 paragraph-xs text-secondary">
                <span className="min-w-0 flex-1">
                  <span className="text-primary">{q.question}</span> {q.assumed ? `Mia assumed: ${q.assumed}` : 'Mia decides as she plans.'}
                </span>
                {locked ? null : <AskMia label="Change what Mia assumed" detail={`${q.question} Mia assumed: ${q.assumed ?? 'nothing yet'}`} />}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {/* the whole summary on the last look only; each step shows its own work (local test 27 Oct: the same four
          boxes on every step, repeating the top line) */}
      {!part || part === 'check' ? <FactStrip state={state} plan={plan} /> : null}

      {part === 'check' && !lookOver ? (
        // One line, not four folds (20 Nov plan, E): the whole campaign is a tap away for the last look
        <button
          type="button"
          onClick={() => setLookOver(true)}
          className="self-start text-left paragraph-sm font-medium text-secondary hover:text-primary"
        >
          Look over the whole campaign <span className="font-normal text-tertiary">· the idea, {bpo ? '' : 'phases, '}jobs, how Mia got here</span>{' '}
          <span aria-hidden="true">›</span>
        </button>
      ) : null}
      {part !== 'check' || lookOver ? (<>
      {shows('idea') ? (<Fold
        id="fold-idea"
        title="The idea"
        summary={<>{plan.concept?.name ?? 'No plan'}{sc?.grade && !sc.thin_history ? ` · self-check ${sc.grade}${sc.overall != null ? ` (${sc.overall})` : ''}` : ''}</>}
        open={folds.has('idea')}
        onToggle={() => toggle('idea')}
      >
        {plan.concept?.big_idea ? <p className="paragraph-sm text-primary">{plan.concept.big_idea}</p> : null}
        <Shape plan={plan} state={state} locked={locked} busy={busy} onSaveBrief={onSaveBrief} onMakePlan={onMakePlan} />
      </Fold>) : null}

      {shows('phases') ? (<Fold
        id="fold-phases"
        title="Phases, budget and targets"
        summary={`${plan.phases.length} phases · ${targets.length} targets${toSet.length && !locked ? `, ${toSet.length} to set` : ''}`}
        open={folds.has('phases')}
        onToggle={() => toggle('phases')}
      >
        {sp?.reason ? (
          <details className="paragraph-xs text-tertiary">
            <summary className="cursor-pointer">How the budget is split</summary>
            <p className="mt-1 text-secondary">{sp.reason}</p>
            {sp.history_notes?.length ? <p className="mt-1">{sp.history_notes.join(' ')}</p> : null}
          </details>
        ) : null}
        <div className="grid gap-3 @2xl:grid-cols-2 @7xl:grid-cols-4">
          {plan.phases.map((p) => (
            <section key={p.phase} className="min-w-0 rounded-xl border border-secondary bg-secondary p-3 flex flex-col gap-2 [overflow-wrap:break-word]">
              <header className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="label-sm text-brand-secondary">{p.phase}</h3>
                  <BudgetField
                    value={split?.[p.phase] ?? null}
                    currency={currency}
                    disabled={locked}
                    onCommit={(v) => onEdit([{ op: 'set_budget', phase: p.phase, value: v }])}
                  />
                </div>
                {pmPhases.has(p.phase) ? <Chip tone="pm">your amount</Chip> : null}
                <p className="paragraph-xs text-tertiary">{p.channels.map(channelLabel).join(' · ')}</p>
                {p.objective ? (
                  <details className="group paragraph-xs text-secondary">
                    {/* clamped when closed, full when open - shown once, not a clamped line plus a full copy (#20) */}
                    <summary className="cursor-pointer line-clamp-2 group-open:line-clamp-none">{p.objective}</summary>
                  </details>
                ) : null}
                {(sp?.channels ?? []).some((c) => c.phase === p.phase) ? (
                  <details className="paragraph-xs">
                    <summary className="cursor-pointer text-tertiary">Money by channel</summary>
                    <div className="mt-1">
                      <ChannelMoney
                        rows={(sp?.channels ?? []).filter((c) => c.phase === p.phase)}
                        currency={currency}
                        disabled={locked}
                        onCommit={(channel, v) => onEdit([{ op: 'set_channel_budget', phase: p.phase, channel, value: v }])}
                      />
                    </div>
                  </details>
                ) : null}
              </header>
              <div className="flex flex-col gap-1.5">
                {targets
                  .filter((t) => t.phase === p.phase)
                  .map((t) => (
                    <Target key={t.key} t={t} disabled={locked} onEdit={onEdit} needsSource={needsSource.has(t.kpi_key)} currency={currency} campaignId={state.campaign.campaign_id} />
                  ))}
                {locked ? null : picking === p.phase ? (
                  <KpiPicker
                    currency={currency}
                    groups={kpiGroups}
                    error={kpiError}
                    busy={busy === 'edit'}
                    taken={new Set(targets.filter((t) => t.phase === p.phase).map((t) => t.kpi_key))}
                    onClose={() => setPicking(null)}
                    onPick={async (key) => {
                      await onEdit([{ op: 'add_kpi', phase: p.phase, kpi_key: key }])
                      setPicking(null)
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="self-start rounded-md border border-dashed border-secondary px-2 py-1 paragraph-xs text-secondary hover:text-primary hover:border-brand"
                    onClick={() => setPicking(p.phase)}
                  >
                    + Add a KPI from the list
                  </button>
                )}
              </div>
            </section>
          ))}
        </div>
      </Fold>) : null}

      {(part === 'targets' || !part) && kpiGroups.length ? (
        // Where the client stands on the KPI list: what targets start from (moved here from Key facts, L3).
        <Fold
          id="fold-stand"
          title={`Where ${state.campaign.client} stands on the KPI list`}
          summary="last results and the last 90 days, where targets start from"
          open={folds.has('stand')}
          onToggle={() => toggle('stand')}
        >
          <WhereTheyStand groups={kpiGroups} />
        </Fold>
      ) : null}
      {shows('jobs') ? (<Fold
        id="fold-jobs"
        title="Jobs for the studio"
        // written, as the Final words box counts them: a job whose only flags are client-to-confirm notes is written,
        // not "to fix" (local test 6, 2 Nov: "11 ready, 2 to fix" beside "19 of 19, 2 to fix")
        summary={`${plan.assets.length} jobs · ${num(plan.credits?.total_planned ?? 0)} credits${
          plan.moved_from_old_builder
            ? plan.moved_from_old_builder.to_flex
              ? ' · from the old builder'
              : ' · made in ClickUp'
            : ` · words: ${plan.assets.filter((a) => a.final_words).length} of ${plan.assets.length} written${
                flaggedJobs.length ? `, ${flaggedJobs.length} to fix` : ''}`
        }`}
        open={folds.has('jobs')}
        onToggle={() => toggle('jobs')}
      >
        <p className="paragraph-xs text-tertiary">Open a job for its words, designer brief and audience.</p>
        {plan.phases.map((p) => {
          const jobs = plan.assets.map((a, i) => ({ a, i })).filter(({ a }) => a.phase === p.phase)
          if (!jobs.length) return null
          return (
            <div key={p.phase} className="rounded-xl border border-secondary bg-secondary">
              {bpo ? null : (
                <p className="px-3 pt-2 label-xs text-tertiary">
                  {p.phase} · {jobs.length} job{jobs.length === 1 ? '' : 's'}
                </p>
              )}
              <ul className="divide-y divide-secondary">
                {jobs.map(({ a, i }) => {
                  const id = a.job_id ?? `${i}-${a.name}`
                  return (
                  <JobRow
                    key={id}
                    a={a}
                    index={i}
                    open={openJobs.has(id)}
                    onToggle={() => setOpenJobs((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n })}
                  >
                    <Job
                      a={a}
                      index={i}
                      disabled={locked}
                      onEdit={onEdit}
                      wordsRunning={state.words_run?.status === 'running'}
                      onRewrite={(ids) => onWriteWords(ids, true)}
                      lastJob={plan.assets.length === 1}
                    />
                  </JobRow>
                  )
                })}
              </ul>
            </div>
          )
        })}
      </Fold>) : null}

      {shows('how') ? (<Fold
        id="fold-how"
        title="How Mia got here"
        summary="her self-check, the checks and the idea in full"
        open={folds.has('how')}
        onToggle={() => toggle('how')}
      >
        <Concept plan={plan} />
        {plan.review ? <SelfCheck review={plan.review} /> : null}
        <ClaimFixes plan={plan} />
        <LeftOut plan={plan} />
        <Checks plan={plan} />
      </Fold>) : null}
      </>) : null}
    </div>
  )
}

// What Mia left out to keep to the channels the PM named: background, never a Your turn line (retest 24 Nov, E30: the
// list sat in the Approve card as a wall of job names)
function LeftOut({ plan }: { plan: Plan }) {
  const left = plan.decisions.left_out ?? []
  const what = [...new Set(left.map((x) => x.job ?? (x.channel ?? '').replace(/_/g, ' ')).filter(Boolean))].sort()
  if (!what.length) return null
  return (
    <div className="mt-3 rounded-lg border border-secondary px-3 py-2">
      <p className="label-sm text-primary">Left out to keep to the channels you named</p>
      <p className="mt-1 paragraph-sm text-secondary">{what.join(' · ')}. Ask Mia to add any you want.</p>
    </div>
  )
}

// Your turn on the Plan tab: everything the PM has to do before approving, in the order to do it. Built from
// the same state the page already had (blockers, flagged words, Mia's questions, the self-check's notes), so no
// logic moved: only where it shows.
function planTurnItems({
  state,
  plan,
  busy,
  onEdit,
  onApprove,
  onWriteWords,
  onReprice,
  reveal,
  onSkipQuestion,
  onFinalCheck,
  onFillTargets,
  onApplyChange,
  onDropChange,
  onFixFinding,
  onFixAll,
  onApplyAllFixes,
  cardError,
  part,
  onMakePlan,
  onKeepPlan,
}: {
  onFixAll?: Props['onFixAll']
  onApplyAllFixes?: Props['onApplyAllFixes']
  onMakePlan?: Props['onMakePlan']
  onKeepPlan?: Props['onKeepPlan']
  state: BuildState
  plan: Plan
  busy: string | null
  onEdit: Props['onEdit']
  onApprove: Props['onApprove']
  onWriteWords: Props['onWriteWords']
  onReprice: Props['onReprice']
  reveal: (id: string, fold?: string, jobIndex?: number) => void
  onSkipQuestion?: Props['onSkipQuestion']
  onFinalCheck?: Props['onFinalCheck']
  onFillTargets?: Props['onFillTargets']
  onApplyChange?: Props['onApplyChange']
  onDropChange?: Props['onDropChange']
  onFixFinding?: Props['onFixFinding']
  cardError?: CardError
  part?: PlanPart
}): TurnItem[] {
  // Order (live test 20 Oct): what changes the plan first, then targets, questions and notes; the final words come
  // last, right before Approve, because they depend on everything above.
  const items: TurnItem[] = []
  const wordItems: TurnItem[] = []
  const jobs = plan.assets
  const wordsRun = state.words_run
  const without = jobs.filter((a) => !a.final_words).length
  const flaggedAll = jobs.map((a, i) => ({ a, i })).filter(({ a }) => a.final_words?.status === 'flagged')
  const notes = flaggedAll.flatMap(({ a, i }) =>
    (a.final_words?.flags ?? [])
      .filter(isWordsNote)
      .map((f) => ({ a, i, where: f.where, note: f.note ?? (f.problem.match(/\((.*)\)$/) ?? [])[1] ?? f.problem })),
  )
  const flagged = flaggedAll.filter(({ a }) => wordsToFix(a))
  const targets = plan.decisions.kpi_targets
  const toSet = targetsToDecide({ plan, campaign: state.campaign })
  const targetKeys = new Set(targets.map((t) => t.key))
  const otherBlockers = state.blockers.filter((b) => !(b.key && (targetKeys.has(b.key) || b.key === 'words' || b.key === 'questions')))
  const recheck = targets.filter((t) => t.recheck && t.value != null)
  const mias = toSet.filter((t) => t.suggested != null && (t.suggested_by === 'mia' || t.fromHistory))
  // The "set these targets" question is the Targets item below; once none are left it's stale.
  const asks = (plan.decisions.ask_pm ?? [])
    .map((q) => (typeof q === 'string' ? { question: q } : q))
    .filter((q) => !('about' in q && q.about === 'Targets'))
  const done = new Set(plan.decisions.notes_done ?? [])
  const lookAt = (plan.review?.scorecard?.look_at ?? []).filter((x) => !done.has(x))
  // What the PM asked for that no job makes (a must-have, an answer asking for work): a real finding, so it leads the
  // notes, and Approve names it (E30). A failed close reading or one from before a change says nothing here.
  const uncovered = plan.review?.stale || plan.review?.audit?.error
    ? []
    : (plan.review?.audit?.uncovered ?? []).filter((u) => !done.has(u.decision))
  const uncoveredHere = part === 'jobs' || part === 'check' || !part

  // A fix card made from a finding or a note that the check has since replaced: it stays here in Your turn, never only in
  // the chat (test 24 Nov, E19/E21: the clusters fix lost its finding when the check re-ran and ended up in the chat)
  // shown here = on this step: findings show on Final words and Check & approve, notes on Jobs and Check & approve
  // (review 24 Nov: a card for a finding still open but not on this step showed nowhere)
  const shownHere = new Set([
    ...(part === 'words' || part === 'check' ? (plan.review?.audit?.jobs ?? []).map(breakLabel) : []),
    ...(part === 'jobs' || part === 'check' ? lookAt.map(noteLabel) : []),
    ...(uncoveredHere ? uncovered.map((u) => missingLabel(u.decision)) : []),
  ])
  const strays = (state.pending ?? []).filter((p) => /^(Fix|Note|Missing) · /.test(p.about ?? '') && !shownHere.has(p.about ?? ''))
  if (strays.length && onApplyChange && onDropChange)
    items.push({
      key: 'waiting-fix',
      title: strays.length === 1 ? "Mia's fix is waiting" : `${strays.length} of Mia's fixes are waiting`,
      detail: 'Made before her latest check. Apply it, or drop it.',
      openByDefault: true,
      more: (
        <ul className="flex flex-col gap-2">
          {strays.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 rounded-lg border border-secondary bg-primary px-3 py-2">
              <p className="paragraph-sm text-primary [overflow-wrap:anywhere]">{p.summary[0]}</p>
              <span className="flex flex-wrap gap-2">
                <Button size="sm" variant="primary" loading={busy === `apply:${p.id}`} onClick={() => void onApplyChange(p.id)}>
                  Apply
                </Button>
                <Button size="sm" onClick={() => void onDropChange(p.id)}>
                  Not now
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ),
    })

  // No Shared Drive: said before approve, since the jobs can't go to Flex without it (Josh, 24 Nov, E17). Settings opens
  // in a new tab and this clears by itself once it's set; it never blocks approve.
  if (part === 'check' && state.shared_drive_set === false)
    items.push({
      key: 'no-drive',
      title: "Add the client's Shared Drive before the jobs go to Flex",
      detail: "Mia makes each job's folder there when you approve. You can approve now and add it after.",
      actions: (
        <a href="/settings/workspace" target="_blank" rel="noopener noreferrer"
           className="inline-flex items-center rounded-lg border border-secondary px-3 py-1.5 paragraph-sm text-primary">
          Add it in Settings
        </a>
      ),
    })

  // A brief that changed under the plan: first, on whichever step the PM is on (it was a separate Do this next box)
  if (state.plan_from_older_brief && onMakePlan)
    items.push({
      key: 'older-brief',
      title: 'The budget, dates, channels or goal changed',
      detail: 'Update the plan for it (everything you decided is kept where it still fits), or keep this plan and fix what no longer fits.',
      openByDefault: true,
      actions: (
        <>
          <PrimaryAction loading={busy === 'plan'} onClick={() => onMakePlan()}>
            Update the plan
          </PrimaryAction>
          {onKeepPlan ? (
            <Button size="sm" loading={busy === 'keep'} onClick={() => void onKeepPlan()}>
              Keep this plan
            </Button>
          ) : null}
        </>
      ),
    })
  if (jobs.length && jobs.every((a) => a.credits == null)) {
    items.push({
      key: 'reprice',
      title: 'Get the prices from Flex',
      detail: 'The jobs have no credits yet: Flex’s prices weren’t read when this plan was made.',
      actions: (
        <PrimaryAction loading={busy === 'reprice'} onClick={() => onReprice()}>
          Get prices
        </PrimaryAction>
      ),
    })
  }
  // Mia writes the words by herself, once, after the plan is settled: questions answered, targets set and the jobs
  // confirmed (Josh, 29 Oct: words written earlier were rewritten after every later change). "About to" only when her
  // next check will write them (auto_words); the button is only for a run that stopped or a job it couldn't write
  const autoWriting = !!(state.check_pending ?? state.checking) && !!state.auto_words && without > 0 && wordsRun?.status !== 'running'
  const afterQuestions = without > 0 && wordsRun?.status !== 'running' && wordsRun?.status !== 'failed' && !state.auto_words
    && (asks.length > 0 || (state.brief?.brief.open_questions?.length ?? 0) > 0 || toSet.length > 0 || !plan.decisions.jobs_confirmed)
  // The working state shows on the row whose work is running (local test 27 Oct: "Fix all" on one row made this row
  // say "Mia is writing the final words" while the pressed row kept a live button). Each job a run writes is marked
  // (build_service.start_words_run); a run with no marks (an older server) still shows here.
  const running = wordsRun?.status === 'running'
  const writingNew = running && (jobs.some((a) => a.writing && !a.final_words) || !jobs.some((a) => a.writing))
  wordItems.push({
    key: 'words',
    title:
      writingNew || autoWriting
        ? 'Mia is writing the final words'
        : afterQuestions
          ? 'Final words come next'
          : !without
          ? 'Final words written'
          : wordsRun?.status === 'failed'
            ? 'Writing stopped part-way'
            : `${without} job${without === 1 ? '' : 's'} still on draft words`,
    done: !without && !writingNew,
    detail:
      writingNew
        ? (
          <div className="flex flex-col gap-1">
            <span>{`${wordsRun?.stage_label ?? 'Writing'}… about a minute for every three jobs. You can keep working.`}</span>
            <WaitLine doing={DOING_WORDS} nuggets={waitNuggets(state)} />
          </div>
        )
        : autoWriting
          ? (
            <div className="flex flex-col gap-1">
              <span>{`Starting on the ${without} jobs without final words. About a minute for every three jobs; you can keep working.`}</span>
              <WaitLine doing={DOING_WORDS} nuggets={waitNuggets(state)} />
            </div>
          )
          : afterQuestions
            ? 'Mia writes the finished copy for every job by herself once you press Looks right on Jobs & budget.'
            : wordsRun?.status === 'failed'
            ? `${jobs.length - without} of ${jobs.length} jobs have their words${wordsRun.error ? ` (${wordsRun.error.replace(/\.$/, '')})` : ''}. Carry on writes the other ${without}.`
            : `Mia couldn't write these by herself. Try again, or ask her what's missing.`,
    actions:
      writingNew || autoWriting ? (
        <Checking label="Writing…" />
      ) : running || afterQuestions ? null : (
        <>
          <PrimaryAction loading={busy === 'words'} onClick={() => onWriteWords()}>
            {wordsRun?.status === 'failed' ? 'Carry on' : 'Try again'}
          </PrimaryAction>
          <AskMia label="Final words" detail="Writing the final words for the jobs" />
        </>
      ),
  })
  if (flagged.length) {
    const fixing = flagged.filter(({ a }) => running && a.writing)
    wordItems.push({
      key: 'fix-words',
      title: fixing.length
        ? `Mia is fixing the words on ${fixing.length} job${fixing.length === 1 ? '' : 's'}`
        : `Fix the words on ${flagged.length} job${flagged.length === 1 ? '' : 's'}`,
      detail: 'Mia checked the words and found something on each. Fix it rewrites with her notes.',
      actions: fixing.length ? (
        <Checking label="Fixing…" />
      ) : (
        <PrimaryAction
          disabled={busy === 'words' || running}
          onClick={() => onWriteWords(flagged.map(({ a }) => a.job_id).filter((x): x is string => !!x), true)}
        >
          Fix all
        </PrimaryAction>
      ),
      more: (
        <ul className="flex flex-col gap-2">
          {flagged.map(({ a, i }) => (
            <li key={i} className="flex flex-wrap items-center justify-between gap-2 paragraph-sm text-primary">
              <span className="min-w-0">
                <span className="font-medium">{a.name}</span>
                <span className="block paragraph-xs text-secondary">{a.final_words?.flags[0]?.problem}</span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                {running && a.writing ? (
                  <Checking label="Fixing…" />
                ) : (
                  <Button size="sm" disabled={!a.job_id || busy === 'words' || running} onClick={() => a.job_id && onWriteWords([a.job_id], true)}>
                    Fix it
                  </Button>
                )}
                <button type="button" className="paragraph-xs underline text-primary" onClick={() => reveal(`job-${i}`, 'jobs', i)}>
                  Look first
                </button>
                <AskMia
                  label={`Words · ${a.name}`}
                  detail={a.final_words?.flags.map((f) => `${f.where}: ${f.problem}`).join('; ')}
                />
              </span>
            </li>
          ))}
        </ul>
      ),
    })
  }
  if (notes.length) {
    wordItems.push({
      key: 'fill-in',
      title: `Fill in ${notes.length} fact${notes.length === 1 ? '' : 's'} only you have`,
      detail: "Mia left a clear gap rather than inventing these. Type them into the job's words, or tell Mia in the chat.",
      openByDefault: true,
      more: (
        <ul className="flex flex-col gap-2">
          {notes.map((n, k) => (
            <li key={k} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-secondary bg-primary px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="paragraph-sm text-primary font-medium">{n.note.replace(/^\[|\]$/g, '')}</span>
                <span className="block paragraph-xs text-tertiary">{n.a.name}</span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={() => reveal(`job-${n.i}`, 'jobs', n.i)}>
                  Open the words
                </Button>
                <AskMia label={`Missing fact · ${n.a.name}`} detail={n.note} />
              </span>
            </li>
          ))}
        </ul>
      ),
    })
  }
  if (toSet.length && !mias.length && onFillTargets) {
    items.push({
      key: 'fill-targets',
      title: "Fill the boxes with Mia's estimates",
      detail: 'Mia works out a number for each empty target from the budget and your history. Nothing is set until you keep it.',
      actions: (
        <PrimaryAction loading={busy === 'fill'} onClick={() => onFillTargets()}>
          Fill them
        </PrimaryAction>
      ),
    })
  }
  // every phase in the plan's order, so the counter keeps its place as set phases leave the list
  // (only phases with a target at all: a phase with none never comes up, review 30 Nov)
  const targetPhases = [...new Set([...plan.phases.map((p) => p.phase), ...toSet.map((t) => t.phase)])].filter(
    (ph) => targets.some((t) => t.phase === ph) || toSet.some((t) => t.phase === ph),
  )
  if (toSet.length) {
    items.push({
      key: 'targets',
      title: `Set ${toSet.length} target${toSet.length === 1 ? '' : 's'}`,
      // the how-to behind Why? (screen walk 23 Nov, theme 5: three lines of it above the boxes)
      why: mias.length
        ? `Each starting number is Mia's estimate or your result from a past campaign. Keep them, or type your own. Estimates show as Mia's, not your data.`
        : 'Type a number for each, or "No target". Ask Mia to fill the boxes with her estimates.',
      openByDefault: true,
      // One phase at a time, in the plan's order (Josh, 24 Nov: eleven targets at once was too much). A phase whose
      // targets are all set leaves the list, so the next one comes up by itself.
      more: (
        <OneAtATime
          noun="Phase"
          numbers={targetPhases.filter((ph) => toSet.some((t) => t.phase === ph)).map((ph) => targetPhases.indexOf(ph) + 1)}
          total={targetPhases.length}
          entries={targetPhases
            .filter((ph) => toSet.some((t) => t.phase === ph))
            .map((ph) => ({
              key: ph,
              node: (
                <section aria-label={`${ph} targets`} className="flex flex-col gap-2">
                  {/* a clear heading for the phase (Josh, 24 Nov, E14) */}
                  <h4 className="text-[17px] leading-6 font-semibold tracking-[-0.01em] text-primary">{ph}</h4>
                  <ul className="flex flex-col gap-2">
                    {toSet.filter((t) => t.phase === ph).map((t) => (
                      <TargetToSet
                        key={t.key}
                        grouped
                        name={t.kpi_name}
                        phase={t.phase}
                        reference={t.account_reference}
                        suggested={t.suggested}
                        suggestedFrom={t.suggested_from}
                        suggestedLabel={t.suggested_label}
                        byMia={t.suggested_by === 'mia'}
                        kind={t.suggested_kind}
                        source={t.suggested_by}
                        readFrom={t.read_from}
                        onSet={(v, note) =>
                          onEdit([{ op: 'set_target', key: t.key, value: v, ...(note && !t.fromHistory ? { estimate_note: note } : {}) }], `target:${t.key}`)
                        }
                        saving={busy === `target:${t.key}`}
                        onNoTarget={() => onEdit([{ op: 'set_target', key: t.key, value: null, no_target: true }])}
                      />
                    ))}
                  </ul>
                  {(() => {
                    // Keep this phase's starting numbers only: the ones on screen (test 24 Nov)
                    const here = mias.filter((t) => t.phase === ph)
                    return here.length > 1 ? (
                      <span>
                        <PrimaryAction
                          loading={busy === `keep:${ph}`}
                          onClick={() =>
                            onEdit(
                              here.map((t) =>
                                t.fromHistory
                                  ? { op: 'set_target', key: t.key, value: t.suggested ?? null }
                                  : { op: 'set_target', key: t.key, value: t.suggested ?? null, estimate_note: t.suggested_from ?? "Mia's estimate" },
                              ),
                              `keep:${ph}`,
                            )
                          }
                        >
                          Keep {here.length === toSet.filter((t) => t.phase === ph).length ? `all ${here.length}` : `Mia's ${here.length}`} in {ph}
                        </PrimaryAction>
                      </span>
                    ) : null
                  })()}
                </section>
              ),
            }))}
        />
      ),
      // "Keep" for the phase on screen is inside each phase (test 24 Nov: "Keep all 9" under the Reach phase would have
      // kept eight numbers in phases the PM hadn't seen)
      actions: (
        <>
          {/* no "See them in the plan": the boxes are right here (theme 5, too many controls) */}
          <AskMia
            label={`Targets to set (${toSet.length})`}
            detail={toSet.map((t) => `${t.phase} ${t.kpi_name}${t.account_reference ? ` (${t.account_reference})` : ''}`).join('; ')}
          />
        </>
      ),
    })
  }
  if (recheck.length) {
    items.push({
      key: 'recheck',
      title: `Recheck ${recheck.length} target${recheck.length === 1 ? '' : 's'} you kept: what ${recheck.length === 1 ? 'it was' : 'they were'} worked from changed`,
      detail: recheck.length === 1 ? (recheck[0].recheck ?? undefined) : 'Keep yours, or use Mia\'s new number.',
      openByDefault: true,
      more: (
        <ul className="flex flex-col gap-2">
          {recheck.map((t) => (
            <li key={t.key} className="flex flex-col gap-1 paragraph-sm text-primary">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0">
                  <span className="font-medium">{t.kpi_name}</span> <span className="text-tertiary">· {t.phase} · {kpiValue(t.value, t.unit, state.campaign.currency)}</span>
                </span>
                <span className="flex items-center gap-2">
                  <Button
                    size="sm"
                    disabled={busy === 'edit'}
                    onClick={() => onEdit([{ op: 'set_target', key: t.key, value: t.value, ...(t.estimate_note ? { estimate_note: t.estimate_note } : {}) }])}
                  >
                    Keep {kpiValue(t.value, t.unit, state.campaign.currency)}
                  </Button>
                  {t.recheck_value != null ? (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busy === 'edit'}
                      onClick={() =>
                        onEdit([{ op: 'set_target', key: t.key, value: t.recheck_value ?? null, estimate_note: t.recheck ?? "Mia's estimate" }])
                      }
                    >
                      Use {kpiValue(t.recheck_value, t.unit, state.campaign.currency)}
                    </Button>
                  ) : null}
                </span>
              </span>
              {recheck.length > 1 && t.recheck ? <span className="paragraph-xs text-secondary">{t.recheck}</span> : null}
            </li>
          ))}
        </ul>
      ),
    })
  }
  otherBlockers.forEach((b, k) => {
    const ji = jobs.findIndex((a) => a.name === b.key)
    const passed = b.what.includes('which has passed')
    items.push({
      key: `blocker-${k}`,
      title: b.what,
      actions: (
        <>
          {passed ? (
            <Button size="sm" loading={busy === 'edit'} onClick={() => onEdit([{ op: 'shift_dates', days: 7 }])}>
              Move all dates a week later
            </Button>
          ) : ji >= 0 ? (
            <Button size="sm" onClick={() => reveal(`job-${ji}`, 'jobs', ji)}>
              Show me
            </Button>
          ) : null}
          <AskMia label="Needs fixing" detail={b.what} />
        </>
      ),
    })
  })
  if (asks.length) {
    // One at a time, most important first, the next after Send or Skip (local test 27 Oct: six open at once under a
    // how-it-works line, and a chat message typed into the wrong answer box)
    const showing = asks.slice(0, 1)
    const done = (plan.decisions.answered ?? []).length
    items.push({
      key: 'questions',
      title: `Mia's question ${done + 1} of ${done + asks.length}`,
      // no "Answer it, or skip it and Mia decides." under the title: the box and Skip are right below (23 Nov list)
      why: 'Skip it and Mia decides, and says what she assumed.',
      openByDefault: true,
      more: (
        <ul className="flex flex-col gap-2">
          {showing.map((q) => (
            <PlanQuestion
              key={String(q.id ?? q.question)}
              q={q as PlanQ}
              busy={busy}
              onAnswer={async (answer) => {
                if (!q.id) return
                // The server applies what the answer changes in the background, with an Undo; the answer never goes
                // to the chat as the PM's message (local test 2, 29 Oct). Mia's line, if any, reaches the chat as hers.
                await onEdit([{ op: 'answer_question', id: String(q.id), answer }])
              }}
              onSkip={() => (q.id && onSkipQuestion ? onSkipQuestion(String(q.id)) : Promise.resolve())}
            />
          ))}
        </ul>
      ),
    })
  }
  const answered = plan.decisions.answered ?? []
  if (answered.length && (part === 'questions' || part === 'check')) {
    items.push({
      key: 'answered',
      title: `${answered.length} answered or skipped`,
      done: true,
    })
  }
  // A remade plan keeps everything the PM decided where it fits; what had no place is listed, not lost (audit 22 Oct).
  const notCarried = (plan.decisions.not_carried ?? []).filter((x) => !done.has(x))
  if (notCarried.length) {
    items.push({
      key: 'not-carried',
      title: `${notCarried.length} of your edits didn't fit the new plan`,
      detail: 'Redo them on the new plan if they still matter, or mark them done.',
      openByDefault: true,
      more: (
        <ul className="flex flex-col gap-2">
          {notCarried.map((x) => (
            <li key={x} className="flex flex-wrap items-start justify-between gap-2 paragraph-sm text-primary">
              <span className="min-w-0 flex-1">{x}</span>
              <button
                type="button"
                disabled={busy === 'edit'}
                onClick={() => onEdit([{ op: 'close_note', text: x }])}
                className="paragraph-xs underline text-secondary hover:text-primary disabled:opacity-50"
              >
                Done
              </button>
            </li>
          ))}
        </ul>
      ),
    })
  }
  // Jobs Mia's close reading found going against what you decided: on Jobs, Final words and Check, so they're fixed
  // before the words are written and the studio gets them (Creative Seat run 26 Oct: they showed only at the end).
  const breaks = plan.review?.audit?.jobs ?? []
  // Mia re-checks by herself after a change (build_service.schedule_check, 27 Oct): while she does, the rows say so
  // in their text and only the check's own row shows "Checking…" (one press used to spin four buttons). Check again
  // stays only for when no check is on its way.
  const checking = !!state.checking || busy === 'check'
  // Shown only when no check is on its way (one waiting or running reads "Mia is checking…" instead), so it promises
  // nothing: an answered question or a brief newer than the plan doesn't start one, and Check again is beside it
  const staleNote = 'Found before your latest change.'
  const checkAction = (stale?: boolean) =>
    checking ? undefined : stale && onFinalCheck ? (
      <Button size="sm" onClick={() => onFinalCheck()}>
        Check again
      </Button>
    ) : undefined
  // Fix all, then Apply all: one press each for every finding (retest 24 Nov, E27: three rounds of Fix it and Apply for
  // what was one change). Each fix still shows on its own finding to read before applying.
  const breakLabels = breaks.map(breakLabel)
  const fixCards = (state.pending ?? []).filter((p) => p.about && breakLabels.includes(p.about))
  const fixingAll = (state.fixing ?? []).some((l) => breakLabels.includes(l))
  // a job counts as fixed once a card waits on any of its findings (one card covers every finding on its job)
  const jobKey = (x: (typeof breaks)[number]) => x.job_id ?? x.job
  const coveredJobs = new Set(breaks.filter((x) => fixCards.some((p) => p.about === breakLabel(x))).map(jobKey))
  const unfixed = breaks.filter((x) => !coveredJobs.has(jobKey(x)))
  const allAction =
    breaks.length < 2 || plan.review?.stale || checking ? undefined : fixingAll ? (
      <Checking label="Writing the fixes…" />
    ) : unfixed.length && onFixAll ? (
      <PrimaryAction loading={busy === 'fix-all'} onClick={() => onFixAll()}>
        Fix {unfixed.length === breaks.length ? 'all ' : ''}{unfixed.length}
      </PrimaryAction>
    ) : fixCards.length && onApplyAllFixes ? (
      <PrimaryAction loading={busy === 'apply-all'} onClick={() => onApplyAllFixes()}>
        Apply all {fixCards.length} fix{fixCards.length === 1 ? '' : 'es'}
      </PrimaryAction>
    ) : undefined
  if (breaks.length) {
    items.push({
      key: 'breaks',
      // the job in the title, the detail once in the list under it (local test 27 Oct: the same sentence twice)
      title:
        breaks.length === 1
          ? `${breaks[0].job} goes against what you decided`
          : `${breaks.length} jobs go against what you decided`,
      detail: checking
        ? 'Mia is checking the plan as it is now.'
        : plan.review?.stale
          ? staleNote
          : fixCards.length && !fixingAll && breaks.length > 1
            ? 'Mia wrote the fixes. Read each one below, then apply them all.'
            : undefined,
      actions: allAction ?? checkAction(plan.review?.stale),
      // one finding at a time (local test 4, 30 Oct: three long findings at once read as a wall)
      more: (
        <OneAtATime
          noun="Finding"
          entries={breaks.map((x) => {
            // one card covers every finding on its job: a finding whose job's card sits on another finding says so,
            // and offers no second Fix (e2e 30 Nov: finding 2 showed nothing while finding 1's fix covered it)
            const own = fixCards.some((p) => p.about === breakLabel(x))
            const holder = own ? -1 : breaks.findIndex((y) => jobKey(y) === jobKey(x) && fixCards.some((p) => p.about === breakLabel(y)))
            return {
            key: `${x.job}-${x.where}-${x.decision}`,
            node: (
              <div className="flex flex-col gap-2 paragraph-sm text-primary">
                <span className="flex flex-wrap items-start justify-between gap-2">
                  <span className="min-w-0 flex-1">
                    {/* the title names the job when there's one finding: not said twice (24 Nov) */}
                    {breaks.length > 1 ? <span className="font-medium">{x.job}: </span> : null}
                    {x.how}
                    <span className="block paragraph-xs text-tertiary">You decided: {x.decision}</span>
                  </span>
                  {/* the job stays as it is, and Mia never raises this again (Josh 19 Dec) */}
                  <button
                    type="button"
                    disabled={busy === 'edit' || checking}
                    onClick={() =>
                      onEdit([{ op: 'settle_finding', job: x.job, job_id: x.job_id, where: x.where, decision: x.decision }])
                    }
                    className="paragraph-xs underline text-secondary hover:text-primary disabled:opacity-50"
                  >
                    It's fine
                  </button>
                </span>
                {holder >= 0 ? (
                  <p className="paragraph-sm text-secondary">
                    Mia's fix for this job is on finding {holder + 1}, and it covers this one too.
                  </p>
                ) : (
                <FindingFix
                  label={breakLabel(x)}
                  detail={`${x.job} (${x.where}): ${x.how} Decided: ${x.decision}`}
                  quick="Fix it to follow what I decided"
                  state={state}
                  busy={busy}
                  onApply={onApplyChange}
                  onDrop={onDropChange}
                  onFix={onFixFinding ? (how) => onFixFinding(breakLabel(x), how) : undefined}
                  cardError={cardError}
                />
                )}
              </div>
            ),
            }
          })}
        />
      ),
    })
  }
  // "Add it to the plan" asks Mia for the change; her card comes back here. "It's covered" settles a wrong one.
  if (uncovered.length && uncoveredHere) {
    items.push({
      key: 'uncovered',
      title:
        uncovered.length === 1
          ? `No job makes "${clip(uncovered[0].decision, 60)}"`
          : `${uncovered.length} things you asked for that no job makes`,
      detail: checking ? 'Mia is checking the plan as it is now.' : 'Ask Mia to add it, or tell her it is already covered.',
      openByDefault: true,
      more: (
        <OneAtATime
          noun="Missing"
          entries={uncovered.map((u) => ({
            key: u.decision,
            node: (
              <div className="flex flex-col gap-2 paragraph-sm text-primary">
                {uncovered.length > 1 ? <p className="label-sm text-primary">{u.decision}</p> : null}
                <span className="flex flex-wrap items-start justify-between gap-2">
                  <span className="min-w-0 flex-1">{u.how}</span>
                  <button
                    type="button"
                    disabled={busy === 'edit' || checking}
                    onClick={() => onEdit([{ op: 'close_note', text: u.decision }])}
                    className="paragraph-xs underline text-secondary hover:text-primary disabled:opacity-50"
                  >
                    It's covered
                  </button>
                </span>
                {/* Mia's card for it (a job added or changed) comes back here with Apply, never only in the chat */}
                <FindingFix
                  label={missingLabel(u.decision)}
                  detail={`You asked for: ${u.decision}. ${u.how}`}
                  quick="Add it to the plan"
                  state={state}
                  busy={busy}
                  onApply={onApplyChange}
                  onDrop={onDropChange}
                  cardError={cardError}
                />
              </div>
            ),
          }))}
        />
      ),
    })
  }
  if (lookAt.length) {
    // One heading per job, its notes under it, each raised once (29 Oct: one job had three separate items, two of them
    // the same notes as on Mia's questions). A note naming no job goes under "The plan as a whole".
    const lower = (t: string) => t.toLowerCase()
    const jobOf = (note: string) =>
      [...jobs].sort((a, b) => b.name.length - a.name.length).find((a) => lower(note).includes(lower(a.name)))?.name ??
      jobs.find((a) => lower(note).includes(lower(a.name.split(':')[0].trim())))?.name ??
      'The plan as a whole'
    const groups = new Map<string, string[]>()
    lookAt.forEach((x) => groups.set(jobOf(x), [...(groups.get(jobOf(x)) ?? []), x]))
    const named = [...groups.keys()].filter((k) => k !== 'The plan as a whole')
    items.push({
      key: 'notes',
      title:
        named.length && named.length === groups.size
          ? `Mia's self-check: ${lookAt.length} note${lookAt.length === 1 ? '' : 's'} on ${named.length === 1 ? named[0] : `${named.length} jobs`}`
          : `Mia's self-check: ${lookAt.length} note${lookAt.length === 1 ? '' : 's'}`,
      // Notes are about the jobs Mia checked: "before your latest change" only when a job itself changed since
      detail: checking
        ? 'Mia is checking the plan as it is now.'
        : plan.review?.jobs_changed
          ? staleNote
          : "Advice, not a must: fix any you want changed. You can approve with them as they are.",
      actions: checkAction(plan.review?.jobs_changed),
      openByDefault: true,
      // one note at a time, its job named above it (local test 4, 30 Oct)
      more: (
        <OneAtATime
          noun="Note"
          entries={[...groups.entries()].flatMap(([job, notes]) =>
            notes.map((x) => ({
              key: x,
              node: (
                <div className="flex flex-col gap-2 paragraph-sm text-primary">
                  <p className="label-sm text-primary">{job}</p>
                  <span className="flex flex-wrap items-start justify-between gap-2">
                    <span className="min-w-0 flex-1">{x}</span>
                    <button
                      type="button"
                      disabled={busy === 'edit'}
                      onClick={() => onEdit([{ op: 'close_note', text: x }])}
                      className="paragraph-xs underline text-secondary hover:text-primary disabled:opacity-50"
                    >
                      It's fine
                    </button>
                  </span>
                  <FindingFix
                    label={noteLabel(x)}
                    detail={x}
                    quick="Fix it"
                    state={state}
                    busy={busy}
                    onApply={onApplyChange}
                    onDrop={onDropChange}
                    cardError={cardError}
                  />
                </div>
              ),
            })),
          )}
        />
      ),
    })
  }
  // A long start with nothing live is said, not left to be found (local test 2, 29 Oct: the campaign started 1 Nov and
  // its first job went live 18 Nov; it follows from making time, but the PM should know and choose)
  const startOn = state.brief?.brief.start_date
  const firstLive = jobs.map((a) => a.launch_date).filter((d): d is string => !!d).sort()[0]
  const gapDays = startOn && firstLive ? Math.round((Date.parse(firstLive) - Date.parse(startOn)) / 86_400_000) : 0
  if (gapDays >= 10)
    items.push({
      key: 'launch-gap',
      title: `Nothing goes live for the first ${gapDays} days`,
      detail: `The campaign starts ${day(startOn!)}; the first job goes live ${day(firstLive!)}, after the time it takes to make. Fine as it is, or ask Mia for a quick piece to run sooner.`,
      actions: <AskMia label="Nothing live at the start" detail={`Campaign starts ${startOn}, first job live ${firstLive}`} />,
    })
  const reconfirm = !plan.decisions.jobs_confirmed && !!(plan.decisions as { jobs_confirmed_sig?: string }).jobs_confirmed_sig
  if (reconfirm && part !== 'jobs' && jobs.length)
    items.push({
      key: 'reconfirm-jobs',
      title: 'The jobs or the money changed since you confirmed them',
      detail: 'Look them over on Jobs & budget, or confirm them as they are now.',
      actions: (
        <PrimaryAction loading={busy === 'edit'} onClick={() => onEdit([{ op: 'confirm_jobs' }])}>
          Looks right
        </PrimaryAction>
      ),
    })
  if ((part === 'jobs' || part === 'check') && !jobs.length) {
    // every job removed (live 3 Nov): Looks right on nothing led to a step that could never finish
    items.push({
      key: 'no-jobs',
      title: 'There are no jobs in the plan',
      detail: 'Ask Mia in the chat to add the jobs you want, or make the plan again from Key facts.',
      actions: <AskMia label="No jobs" detail="Every job was removed from the plan" />,
    })
  } else if (part === 'jobs' || part === 'check') {
    // The studio's real time and capacity, said where the jobs are confirmed (DFSA and AgriAds tests, 24 Nov): due dates
    // Mia moved to what the studio can make from today, jobs that can't be ready, and credits over a sprint with which
    // case it is. Information to act on, never a block.
    // read from the plan as it is now on every load, so it clears once the dates are fixed (review 24 Nov)
    const studioTime = state.studio_time
    if (part === 'jobs' && studioTime && (studioTime.too_late.length || studioTime.too_soon.length)) {
      const late = studioTime.too_late
      const soon = studioTime.too_soon
      items.push({
        key: 'studio-time',
        title: late.length
          ? `${late.length} job${late.length === 1 ? '' : 's'} can't be made in time`
          : `${soon.length} job${soon.length === 1 ? ' is' : 's are'} due sooner than the studio can make ${soon.length === 1 ? 'it' : 'them'}`,
        detail: late.length
          ? 'Move their launch, drop them, or agree a faster turnaround with the studio.'
          : 'Move their due dates later, or agree a faster turnaround with the studio.',
        more: (
          <ul className="flex flex-col gap-1 paragraph-xs text-secondary">
            {[...late, ...soon].map((l) => (
              <li key={l} className="[overflow-wrap:anywhere]">{l}</li>
            ))}
          </ul>
        ),
        actions: <AskMia label="Studio time" detail={[...late, ...soon].join('; ')} />,
      })
    }
    if (state.credits_over) {
      items.push({
        key: 'credits-over',
        title: 'The jobs are over the studio credits for a sprint',
        detail: state.credits_over,
        actions: <AskMia label="Studio credits" detail={state.credits_over} />,
      })
    }
    items.push({
      key: 'confirm-jobs',
      title: state.campaign.client_type === 'bpo' ? 'Check the jobs' : 'Check the jobs and the money', // a BPO plan has no money of ours (E14)
      done: !!plan.decisions.jobs_confirmed,
      // the same total as the jobs list: setup work isn't counted yet (local test 5, 2 Nov: 67 here, 58 in the list)
      detail: `${jobs.length} jobs, ${num(plan.credits?.total_planned ?? jobs.reduce((n, a) => n + (a.credits ?? 0), 0))} credits${
        plan.credits?.setup_not_counted ? ` (plus ${num(plan.credits.setup_not_counted)} for setup work, still to be agreed)` : ''
      }. Change anything below, then confirm: Mia writes the final words once you do.`,
      actions: (
        <PrimaryAction loading={busy === 'edit'} onClick={() => onEdit([{ op: 'confirm_jobs' }])}>
          Looks right
        </PrimaryAction>
      ),
    })
  }
  const stale = jobs.filter((a) => a.words_stale && a.job_id)
  if (stale.length) {
    // Each job on its own row with its own button, and "Rewriting…" there while it runs (local test 27 Oct: the
    // button sat unchanged for the whole rewrite, and a five-job rewrite showed nothing on any job)
    const rewriting = stale.filter((a) => wordsRun?.status === 'running' && a.writing)
    // Settled and waiting: Mia rewrites them by herself before her check (local test 4, 30 Oct: a Rewrite button and
    // "Checking…" showed while she was about to do exactly that), so no button then
    const soon = !rewriting.length && wordsRun?.status !== 'running' && !!state.auto_words && !!(state.check_pending ?? state.checking)
    wordItems.unshift({
      key: 'stale-words',
      title: rewriting.length
        ? `Mia is rewriting ${rewriting.length === 1 ? rewriting[0].name : `${rewriting.length} jobs`} (about a minute for every three jobs)`
        : soon
          ? `Mia is about to rewrite ${stale.length === 1 ? stale[0].name : `${stale.length} jobs`}, then she checks`
        : stale.length === 1
          ? `Rewrite ${stale[0].name}'s words`
          : `Rewrite the words for ${stale.length} jobs`,
      // Says what changed, per job (the job itself, or a fact the words used: the offer, a don't, an answer).
      detail: 'Their words were written before a change. Your own words stay.',
      openByDefault: true,
      more: (
        <ul className="flex flex-col gap-1.5">
          {stale.map((a) => (
            <li key={a.job_id} className="flex flex-wrap items-center justify-between gap-2 paragraph-sm text-primary">
              <span className="min-w-0">
                {a.name} <span className="text-tertiary">· {(a.words_stale_why ?? ['the job changed']).join(', ')}</span>
              </span>
              {wordsRun?.status === 'running' && a.writing ? (
                <Checking label="Rewriting…" />
              ) : soon ? null : (
                <Button size="sm" disabled={wordsRun?.status === 'running' || busy === 'words'} onClick={() => onWriteWords([a.job_id as string], true)}>
                  Rewrite
                </Button>
              )}
            </li>
          ))}
        </ul>
      ),
      actions:
        stale.length > 1 && !rewriting.length && !soon ? (
          <PrimaryAction disabled={busy === 'words' || wordsRun?.status === 'running'} onClick={() => onWriteWords(stale.map((a) => a.job_id as string), true)}>
            Rewrite all {stale.length}
          </PrimaryAction>
        ) : null,
    })
  }
  // A rewrite of words a job already had (a fix's card, Rewrite) while the PM is on Check & approve: said there, since
  // the Final words items aren't (screen walk 23 Nov: nothing said Mia was busy, and Approve led)
  const rewritingNow = wordsRun?.status === 'running' ? jobs.filter((a) => a.writing && a.final_words) : []
  if (rewritingNow.length && !rewritingNow.some((a) => a.words_stale))
    wordItems.push({
      key: 'words-running',
      working: true,
      title: rewritingNow.length === 1
        ? `Mia is rewriting ${rewritingNow[0].name}'s words`
        : `Mia is rewriting the words for ${rewritingNow.length} jobs`,
      detail: 'About a minute for every three jobs. Then she checks again by herself.',
      actions: <Checking label="Rewriting…" />,
    })
  items.push(...wordItems)
  if (onFinalCheck && (part === 'check' || !part)) {
    const at = plan.review?.checked_at
    items.push({
      key: 'final-check',
      // only a task while Mia is checking: running or re-running the check is on Approve itself (flow review U1)
      done: !checking,
      working: checking,
      title: at ? `Mia checked the campaign ${day(at)}` : "Run Mia's final check",
      detail: checking
        ? 'Mia is checking the whole campaign as it is now (a minute or two).'
        : at
          ? 'Mia checks again by herself after each change. Her notes are in "How Mia got here" below.'
          : 'Mia reads the whole campaign as it is now and flags only what really matters.',
      actions: checking ? (
        <Checking />
      ) : (
        <PrimaryAction onClick={() => onFinalCheck()}>{at ? 'Check again' : 'Run the check'}</PrimaryAction>
      ),
    })
  }
  // an answer still being applied changes the plan after approve (review 2 Nov: its edits became a card on the approved
  // campaign that could never apply), so approve waits for it like the check
  const applying = (state.reading_answers ?? 0) > 0
  // while Mia rewrites words the server refuses approve; the button said yes, then the click got a 409 (sweep D6)
  const rewriting = state.words_run?.status === 'running'
  // a brief redraft lands new dates and budget when it ends: the server refuses approve until then (review 25 Nov, B4)
  const redrafting = state.brief_run?.status === 'running'
  const canApprove = !state.blockers.length && !state.plan_from_older_brief && !checking && !applying && !rewriting && !redrafting
  // Mia's check warns, never blocks (review 26 Oct): what's still open is named and approving past it is one explicit
  // confirmation, logged with who approved. A check from before the latest change is "not checked", never "nothing
  // found" (live 28 Oct, Cherry Time: the final words outdated the check, its findings stopped counting, and four jobs
  // with flagged words and an uncovered must-have went to the studio). Same list as build_service.still_open.
  // a close reading that failed is "couldn't run", never "nothing missing" (same as still_open)
  const unchecked = !plan.review?.checked_at || !!plan.review?.stale || !!plan.review?.audit?.error
  const fixPending = jobs.filter((a) => a.words_must_fix && a.final_words)
  const open = unchecked ? [] : breaks
  const outdated = unchecked && !!plan.review
  // Mia's notes are advice and never make this "Approve anyway"; a must-have no job makes does (E30)
  const pastThese = [
    ...(unchecked ? ['no check of the latest version'] : []),
    ...(open.length ? [`${open.length} finding${open.length === 1 ? '' : 's'}`] : []),
    ...(!unchecked && uncovered.length ? [`${uncovered.length} thing${uncovered.length === 1 ? '' : 's'} no job makes`] : []),
    ...(flagged.length ? [`flagged words on ${flagged.length} job${flagged.length === 1 ? '' : 's'}`] : []),
    // its finding closed on Apply; the rewrite that carries the fix hasn't landed (review 25 Nov, B1; still_open)
    ...(fixPending.length ? [`a fix not in ${fixPending.length === 1 ? `${fixPending[0].name}'s` : `${fixPending.length} jobs'`} words yet`] : []),
    // named before approve, and kept in the log after (Sean, live 24 Nov: "what happens to that alert?")
    ...(state.credits_over ? ['jobs over the studio credits'] : []),
  ]
  // the left-out list is background, in "How Mia got here" (E30), never in the Approve card
  const otherWarnings = (state.warnings ?? []).filter(
    (w) => !w.includes('still have flagged words') && !w.startsWith('Mia kept to the channels you named'))
  items.push({
    key: 'approve',
    title: 'Approve the plan',
    detail: canApprove
      ? (pastThese.length
          ? `Still open: ${pastThese.join(', ')}. Fix ${pastThese.length === 1 ? 'it' : 'them'}, or approve past ${pastThese.length === 1 ? 'it' : 'them'}: it's noted in the decision log.`
          : 'Saves the plan to the campaign. Next you send the jobs to Flex.') +
        (unchecked && (plan.review as { error?: string } | undefined)?.error
          ? " Mia's check couldn't run: Check again (a minute or two)." // a failed check isn't an old one (E14)
          : unchecked && plan.review?.audit?.error && !plan.review?.stale
          ? " Part of Mia's check couldn't run: Check again (a minute or two)."
          : unchecked && outdated
          ? " Mia's check is from before your latest changes: Check again reads the campaign as it is now (a minute or two)."
          : '') +
        // the flagged-words warning repeats "flagged words on n jobs" above (local test 4, 30 Oct: the box read as a
        // wall, and the two counts disagreed); any other warning is said once, short
        (otherWarnings.length ? ` Note: ${otherWarnings[0]}${otherWarnings.length > 1 ? ` (and ${otherWarnings.length - 1} more)` : ''}` : '')
      : state.blockers.length || state.plan_from_older_brief
        ? 'Waiting on: ' +
          [...(state.plan_from_older_brief ? ['the brief change above'] : []), ...state.blockers.map((b) => b.what)].slice(0, 4).join(' · ')
        : redrafting
          ? 'Mia is redrafting the brief; approve once she’s done.'
          : applying
          ? 'Mia is applying your last answer (under a minute); approve once she’s done.'
          : rewriting
            ? 'Mia is rewriting words, then she checks again; approve once she’s done.'
            : 'Mia is checking the campaign as it is now (five to ten minutes for a full campaign); approve once she’s done.',
    actions: (
      <span className="flex flex-wrap items-center gap-2">
        {unchecked ? checkAction(true) ?? null : null}
        <ApproveAction past={pastThese} disabled={!canApprove} loading={busy === 'approve'} onApprove={onApprove} />
      </span>
    ),
  })
  // While Mia works on Check & approve, that's the only thing in Your turn: no old findings or notes with live buttons,
  // no Approve, no Skip (Josh, retest 24 Nov, E23: "at these points I have no context that I should be waiting", and
  // "if Mia is doing anything we don't want them to go past, block them or say explicitly they can't go on yet").
  // Fix cards waiting for Apply stay (the stray cards, and the findings item when it holds one), since applying them is
  // still the PM's (review 24 Nov: the early return hid them during the check one Apply started).
  // An applied change waits half a minute for more, then the changed jobs' words are rewritten and the check runs: the
  // server says check_pending with auto_words, not checking, so the old notes (even the one just fixed) showed for
  // two or three minutes with no sign she was working (e2e 30 Nov)
  const rewriteSoon = !!(state.check_pending ?? state.checking) && !!state.auto_words
  if (part === 'check' && (checking || rewriting || applying || rewriteSoon)) {
    const cards = items.filter((i) => i.key === 'waiting-fix' || (i.key === 'breaks' && fixCards.length > 0))
    const what = rewriting || rewriteSoon
      ? { title: 'Mia is rewriting the words for your change', detail: 'About a minute for every three jobs, then she checks the campaign again.' }
      : applying
        ? { title: 'Mia is applying your answer', detail: 'Under a minute, then she checks the campaign again.' }
        : { title: 'Mia is checking your campaign', detail: 'Five to ten minutes for a full campaign. What she finds shows here.' }
    return [{
      key: 'mia-working',
      working: true,
      title: what.title,
      detail: cards.length
        ? `${what.detail} You can apply a waiting fix below, but you can't approve until she's done.`
        : `${what.detail} Nothing needs you, and you can't approve until she's done.`,
      actions: <Checking label="Working…" />,
    }, ...cards]
  }
  return items
}

// "Checking…" where Check again was: plain words, so it reads as working even with animations off (local test 27 Oct:
// spinners stand still under the OS's reduce-motion setting).
function Checking({ label = 'Checking…' }: { label?: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-1.5 paragraph-sm text-tertiary">
      <span aria-hidden="true" className="inline-block h-3.5 w-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
      {label}
    </span>
  )
}

// Approve, or with something still open (Mia's check, findings, notes, flagged words), "Approve anyway" and then one
// confirmation naming them.
function ApproveAction({ past, disabled, loading, onApprove }: {
  past: string[]
  disabled: boolean
  loading: boolean
  onApprove: (pastFindings?: boolean) => Promise<unknown>
}) {
  const [confirming, setConfirming] = useState(false)
  if (!past.length) {
    return (
      <PrimaryAction disabled={disabled} loading={loading} onClick={() => onApprove()}>
        Approve
      </PrimaryAction>
    )
  }
  if (!confirming) {
    return (
      <PrimaryAction disabled={disabled} loading={loading} onClick={() => setConfirming(true)}>
        Approve anyway
      </PrimaryAction>
    )
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="paragraph-xs text-secondary">
        Approve with these still open: {past.join(', ')}?
      </span>
      <PrimaryAction disabled={disabled} loading={loading} onClick={() => onApprove(true)}>
        Yes, approve
      </PrimaryAction>
      <button type="button" onClick={() => setConfirming(false)} className="paragraph-xs underline text-secondary hover:text-primary">
        Not yet
      </button>
    </span>
  )
}

// One of Mia's questions: an answer box with Send (Enter works), Ask Mia, and Skip (Mia decides and says what she
// assumed).
// A finding's label is how Mia's card finds its way back to it (pending.about), so two findings never share one (28 Oct:
// two on the same job and place shared a label, and so a card). Made from the finding's own words, never its place in
// the list, so closing or adding another never moves a card to the wrong one.
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}…` : t)
const tag = (t: string) => {
  let h = 0
  for (const ch of t) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return h.toString(36).slice(0, 4)
}
const breakLabel = (x: { job: string; where: string; decision: string }) => `Fix · ${x.job} (${x.where}) · ${clip(x.decision, 32)}`
const noteLabel = (x: string) => (x.length > 48 ? `Note · ${clip(x, 48)} #${tag(x)}` : `Note · ${x}`)
const missingLabel = (x: string) => (x.length > 48 ? `Missing · ${clip(x, 48)} #${tag(x)}` : `Missing · ${x}`)

type PlanQ = {
  id?: string
  about?: string
  question: string
  impact?: string
  unclear?: { answer: string; why: string; kind?: 'not_an_answer' | 'unclear' }
}

function PlanQuestion({
  q,
  busy,
  onAnswer,
  onSkip,
}: {
  q: PlanQ
  busy: string | null
  onAnswer: (answer: string) => Promise<unknown>
  onSkip: () => Promise<unknown>
}) {
  const [v, setV] = useState('')
  const send = () => {
    if (v.trim() && !busy) void onAnswer(v.trim())
  }
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-secondary bg-primary px-3 py-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          {/* sentence-case the header: some about labels are LLM-written lowercase ("conversion tracking"), so capitalise
              the first letter on display for one consistent look next to the hardcoded ones ("Production") */}
          <span className="paragraph-sm text-primary font-medium">{q.about ? String(q.about).charAt(0).toUpperCase() + String(q.about).slice(1) : 'Question'}</span>
          {q.impact === 'changes_the_plan' ? <Chip tone="mia">changes the plan</Chip> : null}
          <span className="block paragraph-xs text-secondary">{q.question}</span>
          {q.unclear ? (
            // Mia read the last answer as about something else, and asks again (item 15)
            <span className="mt-1 block paragraph-xs text-utility-warning-700 [overflow-wrap:anywhere]">
              You wrote “{q.unclear.answer}”. {q.unclear.why}{' '}
              {q.unclear.kind === 'unclear'
                ? 'Which do you mean? Say it in a few more words.'
                : 'What’s your answer to this one? (Chat messages go in the chat box.)'}
            </span>
          ) : null}
        </div>
        <span className="flex items-center gap-2">
          <AskMia label={`Question${q.about ? ` · ${String(q.about)}` : ''}`} detail={q.question} />
          <button
            type="button"
            disabled={!!busy || !q.id}
            onClick={() => onSkip()}
            className="paragraph-xs underline text-secondary hover:text-primary disabled:opacity-50"
          >
            Skip
          </button>
        </span>
      </div>
      <div className="flex gap-2">
        <label className="sr-only" htmlFor={`pq-${q.id}`}>
          Your answer
        </label>
        <input
          id={`pq-${q.id}`}
          placeholder="Your answer"
          value={v}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              send()
            }
          }}
          className="min-w-0 flex-1 rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm text-primary"
        />
        <Button size="sm" disabled={!v.trim() || !!busy} onClick={send}>
          Send
        </Button>
      </div>
    </li>
  )
}

// One job as one line; opens to the full job (words, designer brief, audience).
function JobRow({
  a,
  index,
  open,
  onToggle,
  children,
}: {
  a: PlanAsset
  index: number
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  // notes for the client to confirm aren't a flag (wordsToFix): those words are written (local test 6, 2 Nov)
  const status = !a.final_words ? undefined : wordsToFix(a) ? 'flagged' : 'ready'
  const dot = a.credits == null || status === 'flagged' ? 'bg-utility-warning-500' : status === 'ready' ? 'bg-utility-success-500' : 'bg-tertiary'
  const label = a.credits == null ? 'no rate yet' : status === 'flagged' ? 'words need a look' : status === 'ready' ? 'words written' : 'no words yet'
  return (
    <li id={`job-${index}`}>
      <button type="button" onClick={onToggle} aria-expanded={open}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-primary">
        <span className={`size-2.5 shrink-0 rounded-full ${dot}`} title={label} aria-label={label} />
        <span className="min-w-0 flex-1 paragraph-sm text-primary">{a.name}</span>
        <span className="paragraph-xs text-tertiary">
          {channelLabel(a.channel)} · {a.ledger_type ?? '—'}
          {a.ledger_tier ? ` ${a.ledger_tier}` : ''}
        </span>
        <span className="paragraph-xs text-secondary tabular-nums">{a.credits == null ? '? credits' : `${num(a.credits)} cr`}</span>
        <span className="paragraph-xs text-tertiary whitespace-nowrap">
          {day(a.due_date)} → {day(a.launch_date)}
        </span>
        <span className="paragraph-xs text-tertiary">{open ? '▴' : '▾'}</span>
      </button>
      {open ? <div className="px-3 pb-3">{children}</div> : null}
    </li>
  )
}

// The starting shape (A4): the playbook the plan was built from, why, and the PM's way to change it. A change
// is saved on the brief, so the next "Make the plan again" builds around it.
function Shape({
  plan,
  state,
  locked,
  busy,
  onSaveBrief,
  onMakePlan,
}: {
  plan: Plan
  state: BuildState
  locked: boolean
  busy: string | null
  onSaveBrief: Props['onSaveBrief']
  onMakePlan: Props['onMakePlan']
}) {
  const { sessionId, activeWorkspace } = useSession()
  const tenantId = activeWorkspace?.tenant_id
  const books = useQuery({
    queryKey: ['playbooks', tenantId],
    queryFn: () => fetchPlaybooks(sessionId!, tenantId!),
    enabled: !!sessionId && !!tenantId && !locked,
    staleTime: 10 * 60 * 1000,
  })
  const pb = plan.decisions.playbook
  const chosen = ((state.brief?.brief ?? {}) as Record<string, unknown>).playbook as string | null | undefined
  if (!pb && locked) return null
  return (
    <Card className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="label-xs text-tertiary">Starting shape</p>
        {pb ? (
          <>
            <p className="subheading-sm text-primary mt-0.5 flex flex-wrap items-center gap-2">
              {pb.name}
              {pb.blend_name ? <span className="paragraph-sm text-secondary">+ {pb.blend_name}</span> : null}
              <Chip tone={pb.made_by === 'pm' ? 'pm' : 'mia'}>{pb.made_by === 'pm' ? 'your choice' : `${pb.confidence} confidence`}</Chip>
            </p>
            <details className="paragraph-xs text-secondary mt-0.5">
              <summary className="cursor-pointer line-clamp-2">{pb.chosen_because}</summary>
              <p className="mt-1">{pb.chosen_because}</p>
            </details>
          </>
        ) : (
          <p className="paragraph-sm text-secondary mt-0.5">This plan was made before playbooks were used. Pick one and make the plan again.</p>
        )}
        {chosen && chosen !== pb?.slug ? (
          <p className="paragraph-xs text-primary mt-1">
            You picked another shape. Make the plan again to build around it.{' '}
            <button type="button" className="underline" disabled={!!busy} onClick={() => onMakePlan()}>
              Make the plan again
            </button>
          </p>
        ) : null}
      </div>
      {locked || !books.data ? null : (
        <label className="flex items-center gap-1 paragraph-xs text-tertiary">
          Change
          <select
            className="max-w-56 rounded-md border border-secondary bg-primary px-2 py-1 paragraph-xs text-primary"
            value={chosen ?? ''}
            disabled={!!busy}
            onChange={(e) => void onSaveBrief({ playbook: e.target.value || null })}
          >
            <option value="">Mia picks</option>
            {books.data.playbooks.map((b) => (
              <option key={b.slug} value={b.slug} title={b.summary}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </Card>
  )
}

function Concept({ plan }: { plan: Plan }) {
  const c = plan.concept
  if (!c) return null // a campaign made to hold Flex's work has no idea: it is a list of jobs
  return (
    <Card>
      <p className="label-xs text-tertiary">The idea</p>
      <h2 className="text-[15px] leading-6 font-semibold tracking-[-0.01em] text-primary mt-1">{c.name}</h2>
      {c.big_idea ? <p className="paragraph-sm text-primary mt-2">{c.big_idea}</p> : null}
      <div className="mt-3 grid gap-3 @xl:grid-cols-2">
        {c.why_this_client_now ? (
          <div className="min-w-0">
            <p className="label-xs text-secondary">Why this client, now</p>
            <p className="paragraph-sm text-secondary mt-0.5">{c.why_this_client_now}</p>
          </div>
        ) : null}
        {c.how_it_differs_from_recent_campaigns ? (
          <div className="min-w-0">
            <p className="label-xs text-secondary">How it differs from recent campaigns</p>
            <p className="paragraph-sm text-secondary mt-0.5">{c.how_it_differs_from_recent_campaigns}</p>
          </div>
        ) : null}
      </div>
    </Card>
  )
}



const BASIS_LABEL: Record<BudgetChannel['basis'], string> = {
  history: 'from results',
  account: 'past rate',
  test: 'test',
  no_basis: 'even',
  pm: 'yours',
}

// Each paid channel's money in the phase, why it got that much, and roughly what it buys at the
// client's past rates. Shown only when the phase has two paid channels or a past rate to show.
function ChannelMoney({
  rows,
  currency,
  disabled,
  onCommit,
}: {
  rows: BudgetChannel[]
  currency: string
  disabled: boolean
  onCommit: (channel: string, v: string | null) => void
}) {
  if (!rows.length || (rows.length === 1 && !rows[0].buys)) return null
  return (
    <ul className="flex flex-col gap-1.5 rounded-md border border-secondary bg-primary p-2">
      {rows.map((c) => (
        <li key={c.channel} className="flex flex-col gap-0.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="paragraph-xs text-primary flex items-center gap-1.5 whitespace-nowrap">
              {channelLabel(c.channel)}
              <Chip tone={c.basis === 'pm' ? 'pm' : c.basis === 'history' ? 'good' : undefined}>{BASIS_LABEL[c.basis]}</Chip>
            </span>
            {rows.length > 1 ? (
              <BudgetField value={c.amount} currency={currency} disabled={disabled} onCommit={(v) => onCommit(c.channel, v)} />
            ) : (
              <span className="paragraph-xs text-secondary">{money(c.amount, currency)}</span>
            )}
          </div>
          <span className="paragraph-xs text-tertiary">
            {c.why}
            {c.buys ? ` About ${num(c.buys.amount)} ${c.buys.unit} at past rates.` : ''}
          </span>
        </li>
      ))}
    </ul>
  )
}

function BudgetField({
  value,
  currency,
  disabled,
  onCommit,
}: {
  value: number | null
  currency: string
  disabled: boolean
  onCommit: (v: string | null) => void
}) {
  if (disabled) return <span className="paragraph-sm text-primary">{money(value, currency)}</span>
  return (
    <label className="flex items-center gap-1 paragraph-xs text-tertiary">
      <span className="sr-only">Budget</span>{moneySign(currency).trim()}
      <Field
        amount
        className="w-24 rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm text-primary text-right"
        value={value}
        placeholder="budget"
        onCommit={(typed) => onCommit(typed || null)}
      />
    </label>
  )
}

function Target({
  t,
  disabled,
  onEdit,
  needsSource = false,
  currency,
  campaignId,
}: {
  t: KpiTarget
  disabled: boolean
  onEdit: Props['onEdit']
  needsSource?: boolean
  currency?: string | null // the target shown with its R or % (review 26 Nov, E14)
  campaignId?: string // for the Leads line: what counts as a lead (lead-source-line.tsx)
}) {
  const missing = t.value == null && !t.no_target
  const basis =
    t.basis === 'mia_estimate' && t.value != null ? (
      <Chip tone="mia">Mia's estimate · you accepted it</Chip>
    ) : t.made_by === 'pm' && t.value != null ? (
      <Chip tone="pm">set by you</Chip>
    ) : t.no_target ? (
      <Chip>no target</Chip>
    ) : t.basis === 'history' ? (
      <Chip tone="mia">from history</Chip>
    ) : t.basis === 'account' ? (
      <Chip tone="mia">from the last 90 days</Chip>
    ) : t.basis === 'budget' ? (
      // What the phase's money buys at the client's past rates (A2); "a ceiling" when spend outscales history.
      <Chip tone="mia">{t.confidence === 'low' ? 'from the budget · a ceiling' : 'from the budget'}</Chip>
    ) : t.suggested != null ? (
      // An empty box with Mia's number in it: the same estimate Your turn offers, so the two never disagree.
      <NeedsYou>Mia suggests {t.suggested_label ?? num(t.suggested)}: keep it or set your own</NeedsYou>
    ) : (
      <NeedsYou>no comparable result: set it</NeedsYou>
    )
  return (
    <div id={`t-${t.key}`} className={`rounded-lg bg-primary px-2 py-1.5 ${missing ? 'border-2 border-utility-warning-300' : 'border border-secondary'}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="label-sm text-primary min-w-0">
          {t.kpi_name}
          {disabled ? null : (
            <button
              type="button"
              className="ml-2 paragraph-xs text-tertiary hover:text-primary"
              aria-label={`Remove ${t.kpi_name}`}
              onClick={() => onEdit([{ op: 'remove_kpi', key: t.key }])}
            >
              Remove
            </button>
          )}
        </p>
        {disabled ? (
          <span className="paragraph-sm text-primary">{kpiValue(t.value, t.unit, currency)}</span>
        ) : (
          <Field
            amount
            aria-label={`${t.kpi_name} target`}
            className="w-24 rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm text-primary text-right"
            placeholder="target"
            value={t.value}
            onCommit={(typed) => onEdit([{ op: 'set_target', key: t.key, value: typed || null }])}
          />
        )}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {basis}
        {t.missed_twice?.length ? <NeedsYou>missed twice running</NeedsYou> : null}
        {!disabled && t.value == null ? (
          <label className="flex items-center gap-1 paragraph-xs text-tertiary">
            <input
              type="checkbox"
              checked={!!t.no_target}
              onChange={(e) => onEdit([{ op: 'set_target', key: t.key, value: null, no_target: e.target.checked }])}
            />
            no target
          </label>
        ) : null}
      </div>
      {t.value == null && !t.no_target && t.account_reference ? (
        // What the account did is the PM's starting point, so it sits on the target, not under "Why".
        <p className="mt-0.5 paragraph-xs text-secondary">{t.account_reference}</p>
      ) : null}
      {t.reason || t.account_reference || needsSource ? (
        // The reason opens on click (it was a paragraph under every target).
        <details className="mt-0.5 paragraph-xs text-tertiary">
          <summary className="cursor-pointer">Why</summary>
          {t.reason ? <p className="mt-0.5">{t.reason}</p> : null}
          {t.account_reference ? <p>For reference: {t.account_reference}</p> : null}
          {needsSource && t.kpi_key !== 'leads' ? <p>Tracked once its source (a HubSpot or Brevo list) is set, after approval.</p> : null}
        </details>
      ) : null}
      {t.kpi_key === 'leads' && campaignId ? <LeadSourceLine campaignId={campaignId} disabled={disabled} /> : null}
    </div>
  )
}

function Job({
  a,
  index,
  disabled,
  onEdit,
  wordsRunning,
  onRewrite,
  lastJob = false,
}: {
  a: PlanAsset
  index: number
  disabled: boolean
  onEdit: Props['onEdit']
  wordsRunning: boolean
  onRewrite: (jobIds: string[]) => Promise<unknown>
  lastJob?: boolean
}) {
  const noRate = a.credits == null
  // Remove asks first: one click dropped a job for good, and a PM removed all 13 one after another (live 3 Nov)
  const [askRemove, setAskRemove] = useState(false)
  const set = (fields: Record<string, string | null>) => onEdit([{ op: 'update_asset', index, job_id: a.job_id, fields }])
  return (
    <article className={`rounded-lg bg-primary p-3 flex flex-col gap-2 ${noRate ? 'border-2 border-utility-warning-300' : 'border border-secondary'}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          {disabled ? (
            <>
              <p className="subheading-sm text-primary break-words">{a.name}</p>
              <p className="paragraph-xs text-tertiary">
                {channelLabel(a.channel)}
                {a.format ? ` · ${a.format}` : ''}
              </p>
            </>
          ) : (
            // Every field a PM changes, on the page (live test 21 Oct: only credits could be edited here).
            <>
              <Field
                aria-label="Job name"
                className="w-full rounded-md border border-transparent hover:border-secondary bg-primary px-1 subheading-sm text-primary"
                value={a.name}
                onCommit={(typed) => typed && set({ name: typed })}
              />
              <div className="flex flex-wrap items-center gap-1 paragraph-xs text-tertiary">
                {channelLabel(a.channel)} ·
                <Field
                  aria-label="Format"
                  className="min-w-0 flex-1 rounded-md border border-transparent hover:border-secondary bg-primary px-1 paragraph-xs text-tertiary"
                  value={a.format ?? ''}
                  placeholder="format"
                  onCommit={(typed) => set({ format: typed || null })}
                />
              </div>
            </>
          )}
        </div>
        {disabled ? null : askRemove ? (
          <span className="flex shrink-0 flex-wrap items-center justify-end gap-2 paragraph-xs">
            <span className="text-secondary">
              {lastJob ? 'This is the last job. Remove it?' : 'Remove this job?'}
            </span>
            <button
              type="button"
              className="text-utility-error-700 hover:underline"
              onClick={() => {
                setAskRemove(false)
                onEdit([{ op: 'remove_asset', index, job_id: a.job_id }])
              }}
            >
              Remove
            </button>
            <button type="button" className="text-tertiary hover:text-primary" onClick={() => setAskRemove(false)}>
              Keep
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="paragraph-xs text-tertiary hover:text-primary shrink-0"
            onClick={() => setAskRemove(true)}
          >
            Remove
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 paragraph-xs text-secondary">
        <span>
          {a.ledger_type ?? 'No type'}
          {a.ledger_tier ? ` · ${a.ledger_tier}` : ''}
        </span>
        {noRate ? <NeedsYou>no rate yet: set credits</NeedsYou> : a.credits_source === 'pm' ? <Chip tone="pm">credits set by you</Chip> : null}
        {disabled ? (
          <span>{a.credits == null ? '—' : `${num(a.credits)} credits`}</span>
        ) : (
          <label className="flex items-center gap-1">
            <Field
              amount
              aria-label={`${a.name} credits`}
              className={`w-16 rounded-md bg-primary px-2 py-1 text-right paragraph-sm text-primary ${noRate ? 'border-2 border-utility-warning-300' : 'border border-secondary'}`}
              placeholder="?"
              value={a.credits}
              onCommit={(typed) => set({ credits: typed || null })}
            />
            credits
          </label>
        )}
      </div>
      {disabled ? null : (
        <div className="flex flex-wrap items-center gap-2 paragraph-xs text-tertiary">
          <label className="flex items-center gap-1">
            Due to the studio
            <Field type="date" className="rounded-md border border-secondary bg-primary px-1 paragraph-xs text-primary"
              value={a.due_date ?? ''} onCommit={(typed) => typed && set({ due_date: typed })} />
          </label>
          <label className="flex items-center gap-1">
            goes live
            <Field type="date" className="rounded-md border border-secondary bg-primary px-1 paragraph-xs text-primary"
              value={a.launch_date ?? ''} onCommit={(typed) => set({ launch_date: typed || null })} />
          </label>
        </div>
      )}
      <p className={`paragraph-xs text-tertiary ${disabled ? '' : 'hidden'}`}>
        Due to the studio {day(a.due_date)} · goes live {day(a.launch_date)}
        {a.due_date_moved_from ? ` · moved earlier from ${day(a.due_date_moved_from)} (its sprint was full)` : ''}
      </p>
      {a.audience && (a.audience.locations?.length || a.audience.interests_or_keywords?.length || a.audience.custom_audiences?.length) ? (
        <details className="paragraph-xs text-secondary">
          <summary className="cursor-pointer text-tertiary">Audience</summary>
          {[
            a.audience.locations?.join(', '),
            a.audience.age_range,
            a.audience.interests_or_keywords?.join(', '),
            a.audience.custom_audiences?.length ? `custom: ${a.audience.custom_audiences.join(', ')}` : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </details>
      ) : null}
      {a.final_words ? (
        <JobWords
          fw={a.final_words}
          index={index}
          jobId={a.job_id}
          moving={/video|animation|motion/i.test(`${a.ledger_type ?? ''} ${a.format ?? ''}`)}
          disabled={disabled}
          running={wordsRunning}
          onEdit={onEdit}
          onRewrite={onRewrite}
        />
      ) : null}
      {a.creative_brief ? <DesignerBrief cb={a.creative_brief} why={a.why} /> : null}
    </article>
  )
}

/** Captions arrive as a list of {platform, text} (the planner layout) or a {platform: text} map. */
function captions(cb: CreativeBrief): [string, string][] {
  const c = cb.captions
  if (!c) return []
  if (Array.isArray(c)) return c.map((x) => [String(x.platform ?? ''), String(x.text ?? '')] as [string, string])
  return Object.entries(c).map(([p, t]) => [p, String(t)] as [string, string])
}

function DesignerBrief({ cb, why }: { cb: CreativeBrief; why?: string }) {
  const list = (v: unknown) => (Array.isArray(v) ? (v as string[]) : v ? [String(v)] : [])
  return (
    <details>
      <summary className="cursor-pointer paragraph-xs text-secondary">Designer brief</summary>
      <div className="mt-2 flex flex-col gap-2 paragraph-xs text-secondary">
        {cb.objective ? <p><b className="text-primary">Objective.</b> {cb.objective}</p> : null}
        {cb.idea ? <p><b className="text-primary">Idea.</b> {cb.idea}</p> : null}
        {cb.artDirection ? <p><b className="text-primary">Look and feel.</b> {cb.artDirection}</p> : null}
        {cb.getRight?.lookHere?.length ? (
          <div>
            <b className="text-primary">Get these right</b>
            <ul className="list-disc pl-4">{cb.getRight.lookHere.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        ) : null}
        {cb.getRight?.holdBack?.length ? (
          <div>
            <b className="text-primary">Hold back</b>
            <ul className="list-disc pl-4">{cb.getRight.holdBack.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        ) : null}
        {cb.slides?.length ? (
          <div>
            <b className="text-primary">Frame by frame</b>
            <ol className="list-decimal pl-4">
              {cb.slides.map((s, i) => (
                <li key={i}>
                  {s.description}
                  {s.wordsOnAsset ? <span className="block text-primary">Words on it: “{s.wordsOnAsset}”</span> : null}
                </li>
              ))}
            </ol>
          </div>
        ) : null}
        {captions(cb).length ? (
          <div>
            <b className="text-primary">Captions</b>
            {captions(cb).map(([p, t], i) => (
              <p key={i}><span className="text-tertiary">{p}:</span> {t}</p>
            ))}
          </div>
        ) : null}
        {typeof cb.copy === 'string' && cb.copy ? <p><b className="text-primary">Copy.</b> {cb.copy}</p> : null}
        {list(cb.requirements).length ? <p><b className="text-primary">Requirements.</b> {list(cb.requirements).join(' · ')}</p> : null}
        {cb.sizes?.length ? <p><b className="text-primary">Sizes.</b> {cb.sizes.join(' · ')}</p> : null}
        {why ? <p className="text-tertiary">Why this job: {why}</p> : null}
      </div>
    </details>
  )
}

function Checks({ plan }: { plan: Plan }) {
  // a campaign moved from the old builder has no checks: no planner ran (review 5 Nov: the fold crashed the page)
  const checks = plan.checks ?? []
  if (!checks.length) return null
  const bad = checks.filter((c) => !c.ok)
  return (
    <details className="rounded-xl border border-secondary bg-primary p-4">
      <summary className="cursor-pointer subheading-sm text-primary">
        Mia's checks · {checks.length - bad.length} of {checks.length} pass
      </summary>
      <ul className="mt-2 flex flex-col gap-1 paragraph-sm">
        {checks.map((c) => (
          <li key={c.check} className={c.ok ? 'text-secondary' : 'text-utility-warning-700'}>
            {c.ok ? '✓' : '⚠'} {c.check}: <span className="text-tertiary">{c.detail}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

// What Mia corrected in her own plan against the client's data before the PM saw it (claim_check, DFSA test 24 Nov),
// or that she couldn't check: the PM sees she checks herself, and what she had wrong.
function ClaimFixes({ plan }: { plan: Plan }) {
  const fixes = plan.claim_fixes ?? []
  if (plan.claim_check_error) {
    return <p className="paragraph-sm text-utility-warning-700">⚠ {plan.claim_check_error}</p>
  }
  if (!fixes.length) return null
  return (
    <details className="rounded-xl border border-secondary bg-primary p-4">
      <summary className="cursor-pointer subheading-sm text-primary">
        Mia corrected {fixes.length} of her claims against your data
      </summary>
      <ul className="mt-2 flex flex-col gap-3 paragraph-sm">
        {fixes.map((f, i) => (
          <li key={i} className="flex flex-col gap-0.5">
            <span className="label-sm text-secondary">{f.where}</span>
            <span className="text-tertiary line-through [overflow-wrap:anywhere]">{f.was}</span>
            <span className="text-primary [overflow-wrap:anywhere]">{f.now}</span>
            {f.why ? <span className="paragraph-xs text-tertiary">Why: {f.why}</span> : null}
          </li>
        ))}
      </ul>
    </details>
  )
}

const PART_LABELS: Record<string, string> = {
  grounded: 'Numbers come from the data',
  learns: 'Learns from the best campaigns',
  builds_on_best: 'Builds on the best ads',
  on_brand: 'Fits the brand guide',
  targets: 'Targets vs best results so far',
  ready: 'Ready to make',
}

// Mia's own review of the plan (plan §4.3): every number checked against the client file, and the
// plan scored against the client's best past campaigns. What the PM reads first, so they don't have
// to fact-check the whole plan.
function SelfCheck({ review }: { review: PlanReview }) {
  if (review.error || !review.scorecard) {
    return <Card className="paragraph-sm text-tertiary">Mia's self-check couldn't run on this plan.</Card>
  }
  const sc = review.scorecard
  const fc = review.fact_check
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-[15px] leading-6 font-semibold tracking-[-0.01em] text-primary">Mia's self-check</h2>
        {sc.thin_history ? (
          <Chip>Not graded: no past results on these KPIs to compare with</Chip>
        ) : (
          <span className="rounded-full bg-brand-solid px-3 py-0.5 subheading-sm text-primary-onbrand">
            {sc.grade} · {sc.overall}
          </span>
        )}
        {sc.best_past.length ? (
          <span className="paragraph-xs text-tertiary">
            Judged against {sc.best_past.map((b) => `${b.campaign} (${b.kpis_hit} of ${b.kpis} targets hit)`).join(', ')}
          </span>
        ) : null}
      </div>
      <ul className="mt-3 grid gap-2 @xl:grid-cols-2">
        {Object.entries(sc.parts).filter(([, p]) => !p.model_judgement).map(([k, p]) => (
          <li key={k} className="min-w-0">
            <div className="flex items-center justify-between gap-2 paragraph-sm">
              <span className="text-primary">{PART_LABELS[k] ?? k}</span>
              <span className="tabular-nums text-secondary">{p.score == null ? 'n/a' : p.score}</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-tertiary overflow-hidden" aria-hidden="true">
              <div
                className={p.score != null && p.score < 60 ? 'h-full bg-utility-warning-600' : 'h-full bg-brand-solid'}
                style={{ width: `${p.score ?? 0}%` }}
              />
            </div>
            {p.why ? <p className="paragraph-xs text-tertiary mt-1">{p.why}</p> : null}
          </li>
        ))}
      </ul>
      {Object.entries(sc.parts).some(([, p]) => p.model_judgement) ? (
        <div className="mt-3">
          <p className="label-xs text-secondary">Mia's judgement (not in the grade: read the reasons)</p>
          <ul className="mt-1 flex flex-col gap-1 paragraph-xs text-secondary">
            {Object.entries(sc.parts)
              .filter(([, p]) => p.model_judgement)
              .map(([k, p]) => (
                <li key={k}>
                  <span className="text-primary">{PART_LABELS[k] ?? k}:</span> {p.why}
                </li>
              ))}
          </ul>
        </div>
      ) : null}
      {review.audit?.jobs?.length ? (
        <div className="mt-3 rounded-lg border border-utility-warning-300 bg-utility-warning-100 px-3 py-2 text-utility-warning-700">
          <p className="label-sm">Jobs that go against what you decided</p>
          <ul className="mt-1 flex flex-col gap-1 paragraph-sm">
            {review.audit.jobs.map((x) => (
              <li key={`${x.job}-${x.where}-${x.decision}`}>
                <span className="font-medium">{x.job}</span> ({x.where}): {x.how}{' '}
                <span className="text-tertiary">Decided: {x.decision}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {review.audit?.chat?.length ? (
        <div className="mt-3 rounded-lg border border-secondary px-3 py-2">
          <p className="label-sm text-primary">Said in the chat, not in the plan yet</p>
          <ul className="mt-1 flex flex-col gap-1 paragraph-sm text-secondary">
            {review.audit.chat.map((x) => (
              <li key={x.said}>
                “{x.said}”: {x.missing} Ask Mia to make the change, then press Apply.
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {sc.look_at.length ? (
        <div className="mt-3 rounded-lg border border-utility-warning-300 bg-utility-warning-100 px-3 py-2 text-utility-warning-700">
          <p className="label-sm">Worth a look</p>
          <ol className="mt-1 list-decimal pl-5 paragraph-sm flex flex-col gap-1">
            {sc.look_at.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ol>
        </div>
      ) : null}
      {sc.worth_asking?.length ? (
        <div className="mt-3 rounded-lg border border-secondary px-3 py-2">
          <p className="label-sm text-primary">Ideas for later</p>
          <ul className="mt-1 flex flex-col gap-1 paragraph-sm text-secondary">
            {sc.worth_asking.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {fc && fc.unsupported.length ? (
        <details className="mt-2">
          <summary className="cursor-pointer paragraph-xs text-tertiary">
            {fc.unsupported.length} line(s) with numbers that aren't in the client file
          </summary>
          <ul className="mt-1 paragraph-xs text-secondary flex flex-col gap-0.5">
            {fc.unsupported.map((u) => (
              <li key={u.where + u.numbers.join()}>
                {u.where}: {u.numbers.join(', ')}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </Card>
  )
}
