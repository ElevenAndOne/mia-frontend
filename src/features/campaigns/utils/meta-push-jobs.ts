// One Meta campaign per job (11 Dec): what Meta refused, job by job, in plain words.

import type { MetaPushResult } from '../types'

/** One line per job Meta refused, with its step and Meta's reason. [] when nothing was refused, or for a push of
 *  one campaign for the whole channel (its own result says it). */
export function jobRefusals(r: MetaPushResult | null | undefined): string[] {
  if (!r?.per_job) return []
  return (r.jobs ?? [])
    .filter((j) => !j.success || (j.ads ?? []).some((a) => !a.success))
    .map((j) => {
      const why = j.stage === 'campaign' ? j.campaign : j.stage === 'adset' ? j.adset : (j.ads ?? []).find((a) => !a.success)
      const step = j.stage === 'adset' ? 'ad set' : j.stage ?? 'ad'
      const reason = why?.message || why?.error
      return `${j.name ?? 'A job'}: Meta refused it at the ${step} step${reason ? `: ${reason}` : ''}.`
    })
}
