import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSession } from '../../../contexts/session-context'
import * as api from '../api'
import { num } from './parts'

// One short line under Leads: what counts as a lead for this client, or Mia's question with up to three choices
// (backend services/lead_source.py, docs2/LEAD_COUNTING_PLAN_2026-12-15.md). Used on the Targets step and the
// Results tab. Mia finds it herself when the client's own setup settles it; a person picks only when she asks or
// taps "change".
export function LeadSourceLine({
  campaignId,
  disabled: locked = false,
  onSaved,
  blankReason,
}: {
  campaignId: string
  disabled?: boolean
  onSaved?: () => void
  blankReason?: string | null // why the number is blank, said under what it counts (a question replaces it)
}) {
  const { sessionId, activeWorkspace } = useSession()
  const disabled = locked || activeWorkspace?.role === 'viewer' // viewers can't pick (the save needs analyst)
  const tenantId = activeWorkspace?.tenant_id
  const qc = useQueryClient()
  const [changing, setChanging] = useState(false)
  const [onlyHere, setOnlyHere] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const key = ['lead-source', tenantId, campaignId, changing]
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.fetchLeadSource(sessionId!, tenantId!, campaignId, changing),
    enabled: !!sessionId && !!tenantId,
    staleTime: 60_000,
    placeholderData: (prev) => prev, // "change" keeps the line on screen while Mia's list loads
  })
  const s = q.data
  // Mia just set it herself from the client's setup: the numbers on screen were counted without it
  const justSet = !!s?.just_set
  useEffect(() => {
    if (justSet) onSaved?.()
  }, [justSet]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return null

  const pick = async (event: string) => {
    setBusy(true)
    setErr(null)
    try {
      const next = await api.saveLeadSource(sessionId!, tenantId!, campaignId, event, onlyHere)
      qc.setQueryData(['lead-source', tenantId, campaignId, false], next)
      void qc.invalidateQueries({ queryKey: ['lead-source', tenantId] })
      setChanging(false)
      onSaved?.()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save it.')
    } finally {
      setBusy(false)
    }
  }

  const choosing = !s.current || changing
  return (
    <div className="mt-1 paragraph-xs text-tertiary">
      {s.current ? (
        <p title={s.current.why ?? undefined}>
          Counts: {s.current.label}
          {s.current.scope === 'campaign' && !s.current.fixed ? ' (this campaign only)' : ''}
          {s.current.set_by === 'mia' ? ' · Mia found it' : ''}
          {!disabled && !s.current.fixed ? (
            <button type="button" className="ml-1 underline hover:text-primary" onClick={() => setChanging((c) => !c)}>
              {changing ? 'keep it' : 'change'}
            </button>
          ) : null}
        </p>
      ) : null}
      {s.current && blankReason ? <p>{blankReason}</p> : null}
      {!s.current && s.question ? (
        <p className={s.options.length ? 'text-utility-warning-700' : undefined}>{s.question}</p>
      ) : null}
      {choosing && !disabled && s.options.length ? (
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {s.options
            .filter((o) => o.event_name !== s.current?.event_name)
            .map((o) => (
              <button
                key={o.event_name}
                type="button"
                disabled={busy}
                title={o.marked_by.join(', ') || undefined}
                className="rounded-md border border-secondary bg-primary px-2 py-0.5 text-secondary hover:text-primary disabled:opacity-50"
                onClick={() => void pick(o.event_name)}
              >
                {o.label} · {num(o.count_90d)} in 90 days
              </button>
            ))}
          {s.has_leads_kpi ? (
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={onlyHere} onChange={(e) => setOnlyHere(e.target.checked)} />
              only this campaign
            </label>
          ) : null}
        </div>
      ) : null}
      {changing && q.isFetching ? <p>Mia is looking…</p> : null}
      {changing && !q.isFetching && !s.options.filter((o) => o.event_name !== s.current?.event_name).length ? (
        <p>Mia found no other lead event on the site.</p>
      ) : null}
      {err ? <p className="text-utility-error-700">{err}</p> : null}
    </div>
  )
}
