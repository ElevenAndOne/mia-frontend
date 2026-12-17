import type { BuildRun, BuildState } from '../types'
import { channelLabel, money } from './parts'

// Content for the calm rotating wait line (#18). Kept out of the component file so nothing here is a React component
// (fast-refresh stays happy) and so it can read money/channelLabel from parts without a cycle (parts imports only the
// WaitLine component, never this).

// "What Mia's doing now", per run stage, in plainer words than the terse stage label shown above the bar.
const PLAN_DOING: Record<string, string> = {
  reading: 'Reading the brief and the client’s recent results.',
  options: 'Weighing a few ways to shape the campaign.',
  choosing: 'Choosing the phases and how the budget is split.',
  jobs: 'Writing each job — the ads, posts and emails. This is the long part.',
  questions: 'Working out what’s worth checking with you.',
  checks: 'Checking everything against what you decided.',
}
const BRIEF_DOING: Record<string, string> = {
  reading: 'Reading what you gave Mia.',
  brief: 'Pulling it into a clear brief.',
}
export const DOING_WORDS = 'Writing the finished words for each job — about a minute for every three.'
export const DOING_FIX = 'Rewriting the whole job to follow your note.'

export function doingForRun(what: 'plan' | 'brief', run: BuildRun): string | null {
  const map = what === 'plan' ? PLAN_DOING : BRIEF_DOING
  if (run.stage && map[run.stage]) return map[run.stage]
  return run.stage_label ? `${run.stage_label}…` : null
}

function listWords(xs: string[]): string {
  if (xs.length <= 1) return xs.join('')
  if (xs.length === 2) return `${xs[0]} and ${xs[1]}`
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`
}
function shortGoal(g: string): string {
  const s = g.trim().replace(/\s+/g, ' ')
  const cut = s.length > 90 ? `${s.slice(0, 88).replace(/[\s,;:]+\S*$/, '')}…` : s
  return /[.!?…]$/.test(cut) ? cut : `${cut}.`
}

// Calm facts about this campaign for the rotating line. Only what's known: during a plan build the plan isn't made yet,
// so these come from the brief; once it exists, the channels and phases come from the plan.
export function waitNuggets(state: BuildState): string[] {
  const b = state.brief?.brief
  const chans = [...new Set(state.plan?.phases?.flatMap((p) => p.channels) ?? b?.channels_requested ?? [])].filter(Boolean)
  const chanText = chans.length ? listWords(chans.map(channelLabel)) : ''
  const budget = state.campaign.budget_total ?? b?.budget_total ?? null
  const client = state.campaign.client
  const phases = (state.plan?.phases ?? []).map((p) => p.phase).filter(Boolean)
  const goal = b?.goal
  const out: string[] = []
  if (client && budget != null)
    out.push(`This plan is for ${client} — ${money(budget, state.campaign.currency)}${chanText ? ` across ${chanText}` : ''}.`)
  else if (client && chanText) out.push(`This plan is for ${client}, across ${chanText}.`)
  if (phases.length) out.push(`${phases.length} phase${phases.length === 1 ? '' : 's'}: ${listWords(phases)}.`)
  if (goal) out.push(`The goal you set: ${shortGoal(goal)}`)
  if (!budget && chanText) out.push(`Channels in play: ${chanText}.`)
  return out
}
