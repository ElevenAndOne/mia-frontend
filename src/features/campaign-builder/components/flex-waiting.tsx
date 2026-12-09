import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Button } from '../../../components/button'
import { useSession } from '../../../contexts/session-context'
import * as api from '../api'
import type { FlexWaitingRow } from '../types'
import { Card, day } from './parts'

// Work that starts in Flex (Flex's note, 4 Dec): client tasks made in Flex and requests clients log in the Flex portal
// wait there for a Mia job. The PM adds them to this campaign here; they then sit in the list below as jobs not sent
// yet, and Send to Flex links each one (a Flex task becomes that Mia job, so nothing is made twice).
export function FlexWaiting({ campaignId, phases, jobCount, onAdded }: { campaignId: string; phases: string[]; jobCount: number; onAdded: () => void }) {
  const { sessionId, activeWorkspace } = useSession()
  const tenantId = activeWorkspace?.tenant_id
  const qc = useQueryClient()
  const key = ['campaign-flex-waiting', tenantId, campaignId]
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.fetchFlexWaiting(sessionId!, tenantId!, campaignId),
    enabled: !!sessionId && !!tenantId,
    refetchOnWindowFocus: 'always',
    refetchOnMount: 'always',
  })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [picked, setPhase] = useState('')
  // the phases arrive with the jobs, after this card first shows: the one shown in the picker is the one sent
  const phase = phases.includes(picked) ? picked : (phases[0] ?? '')
  // a job from Flex taken off the list below waits here again
  const refetch = q.refetch
  useEffect(() => {
    void refetch()
  }, [jobCount, refetch])
  const [showOther, setShowOther] = useState(false)
  const w = q.data
  if (!w || !w.linked) return null
  const rows: FlexWaitingRow[] = [...w.requests, ...w.tasks]
  const open = rows.filter((r) => !r.added)
  const here = open.filter((r) => r.fit === 'here' || r.fit === 'link')
  const other = open.filter((r) => r.fit !== 'here' && r.fit !== 'link')
  if (!open.length && !w.error) return null

  const add = async (label: string, items: FlexWaitingRow[]) => {
    setBusy(label)
    setError(null)
    setSaid(null)
    try {
      const out = await api.addFlexWaiting(sessionId!, tenantId!, campaignId, items.map((r) => ({ kind: r.kind, id: r.id })), phase || null)
      setSaid(`Added ${out.added} job${out.added === 1 ? '' : 's'}. ${out.added === 1 ? 'It is' : 'They are'} in the job list on this page: send to Flex to link ${out.added === 1 ? 'it' : 'them'}.`)
      await qc.invalidateQueries({ queryKey: key })
      onAdded()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong')
    } finally {
      setBusy(null)
    }
  }

  const line = (r: FlexWaitingRow) =>
    [
      r.kind === 'client_request' ? `Client request${r.from ? ` from ${r.from}` : ''}` : `Flex task${r.flex_status ? ` · ${r.flex_status}` : ''}`,
      r.due_date ? `due ${day(r.due_date)}` : null,
      r.kind === 'client_request' && (r.makes ?? 1) > 1 ? `${r.makes} jobs (${(r.uses ?? []).join(', ')})` : null,
      r.kind === 'flex_task' && r.credits != null ? `${r.credits} credits` : null,
      r.flex_campaign ? `in ${r.ad_hoc ? 'Ad hoc' : r.flex_campaign}` : null,
    ]
      .filter(Boolean)
      .join(' · ')

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="subheading-sm text-primary">Waiting in Flex for a Mia job</p>
        {here.length > 1 ? (
          <Button size="sm" variant="primary" loading={busy === 'all'} disabled={!!busy} onClick={() => void add('all', here)}>
            Add all {here.length}
          </Button>
        ) : null}
      </div>
      {w.error ? <p className="paragraph-sm text-utility-warning-700">{w.error}</p> : null}
      {error ? <p className="paragraph-sm text-utility-error-700">{error}</p> : null}
      {said ? <p className="paragraph-sm text-utility-success-700">{said}</p> : null}
      {here.length && phases.length > 1 ? (
        <label className="flex items-center gap-2 paragraph-xs text-tertiary">
          Add to phase
          <select className="rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm text-primary" value={phase}
            onChange={(e) => setPhase(e.target.value)}>
            {phases.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </label>
      ) : null}
      {here.map((r) => (
        <div key={`${r.kind}-${r.id}`} className="flex flex-wrap items-start justify-between gap-3 border-t border-secondary pt-3 first:border-t-0 first:pt-0">
          <div className="min-w-0 max-w-[60ch]">
            <p className="paragraph-sm text-primary">{r.name ?? 'No name'}</p>
            <p className="paragraph-xs text-tertiary">{line(r)}</p>
            {r.fit === 'link' && r.why ? <p className="paragraph-xs text-secondary">{r.why}</p> : null}
          </div>
          <Button size="sm" variant="secondary" loading={busy === r.id} disabled={!!busy} onClick={() => void add(r.id, [r])}>
            Add to this campaign
          </Button>
        </div>
      ))}
      {!here.length && other.length ? (
        <p className="paragraph-sm text-secondary">Nothing waiting belongs to this campaign.</p>
      ) : null}
      {other.length ? (
        <button type="button" className="self-start paragraph-xs text-tertiary underline hover:text-primary" onClick={() => setShowOther((v) => !v)}>
          {showOther ? 'Hide' : `${other.length} waiting for another campaign`}
        </button>
      ) : null}
      {showOther
        ? other.map((r) => (
            <div key={`${r.kind}-${r.id}`} className="border-t border-secondary pt-3">
              <p className="paragraph-sm text-primary">{r.name ?? 'No name'}</p>
              <p className="paragraph-xs text-tertiary">{line(r)}</p>
              {r.why ? <p className="paragraph-xs text-secondary">{r.why}</p> : null}
              {r.fit === 'elsewhere' && r.campaign_id ? (
                <Link className="paragraph-xs text-brand-secondary underline" to={`/campaign-builder/${r.campaign_id}/studio`}>
                  Open {r.campaign ?? 'that campaign'}
                </Link>
              ) : r.can_make_home ? (
                <Link className="paragraph-xs text-brand-secondary underline" to="/campaign-builder">
                  Make its campaign on the campaigns page
                </Link>
              ) : null}
            </div>
          ))
        : null}
    </Card>
  )
}
