import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Button } from '../../../components/button'
import { useSession } from '../../../contexts/session-context'
import * as api from '../api'
import type { FlexWaitingRow } from '../types'
import { Card } from './parts'

// Work waiting in Flex for a Mia job, by the Flex campaign it sits in (Flex's note, 4 Dec). Each group opens the Mia
// campaign that holds it. A Flex campaign Mia has no campaign for (a client's Ad hoc one, or one made in Flex) gets
// one in a click: a plain list of work, with no plan or KPIs.
export function FlexWaitingBoard() {
  const { sessionId, activeWorkspace } = useSession()
  const tenantId = activeWorkspace?.tenant_id
  const navigate = useNavigate()
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['campaign-flex-waiting', tenantId, 'all'],
    queryFn: () => api.fetchFlexWaitingAll(sessionId!, tenantId!),
    enabled: !!sessionId && !!tenantId,
    refetchOnMount: 'always',
  })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const w = q.data
  if (!w || !w.linked) return null
  const open: FlexWaitingRow[] = [...w.requests, ...w.tasks].filter((r) => !r.added)
  if (!open.length && !w.error) return null

  type Group = { key: string; name: string; rows: FlexWaitingRow[]; campaignId?: string; campaign?: string; make: boolean; why?: string }
  const groups = new Map<string, Group>()
  for (const r of open) {
    const key = r.flex_campaign_id ?? 'none'
    const g: Group = groups.get(key) ?? { key, name: r.ad_hoc ? 'Ad hoc' : (r.flex_campaign ?? 'No campaign'), rows: [], make: false }
    g.rows.push(r)
    if (r.campaign_id) {
      g.campaignId = r.campaign_id
      g.campaign = r.campaign
    }
    if (r.can_make_home) g.make = true
    if (r.fit === 'no' && r.why) g.why = r.why
    groups.set(key, g)
  }

  const make = async (g: Group) => {
    setBusy(g.key)
    setError(null)
    try {
      const out = await api.makeFlexHome(sessionId!, tenantId!, g.key)
      await qc.invalidateQueries({ queryKey: ['campaign-board', tenantId] })
      await qc.invalidateQueries({ queryKey: ['campaign-flex-waiting', tenantId] })
      navigate(`/campaign-builder/${out.campaign_id}/studio`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong')
    } finally {
      setBusy(null)
    }
  }

  const count = (g: Group) => {
    const requests = g.rows.filter((r) => r.kind === 'client_request').length
    const tasks = g.rows.length - requests
    return [tasks ? `${tasks} Flex task${tasks === 1 ? '' : 's'}` : null, requests ? `${requests} client request${requests === 1 ? '' : 's'}` : null]
      .filter(Boolean)
      .join(' · ')
  }

  return (
    <Card className="flex flex-col gap-3">
      <p className="subheading-sm text-primary">Waiting in Flex for a Mia job</p>
      {w.error ? <p className="paragraph-sm text-utility-warning-700">{w.error}</p> : null}
      {error ? <p className="paragraph-sm text-utility-error-700">{error}</p> : null}
      {[...groups.values()].map((g) => (
        <div key={g.key} className="flex flex-wrap items-center justify-between gap-3 border-t border-secondary pt-3 first:border-t-0 first:pt-0">
          <div className="min-w-0">
            <p className="paragraph-sm text-primary">{g.name}</p>
            <p className="paragraph-xs text-tertiary">
              {count(g)}
              {g.campaignId ? '' : g.make ? ' · no Mia campaign holds this work yet' : g.key === 'none' ? ' · it has no campaign in Flex: file it under one there first' : g.why ? ` · ${g.why}` : ''}
            </p>
          </div>
          {g.campaignId ? (
            <Button size="sm" variant="secondary" onClick={() => navigate(`/campaign-builder/${g.campaignId}/studio`)}>
              Open {g.campaign ?? 'its campaign'}
            </Button>
          ) : g.make ? (
            <Button size="sm" variant="primary" loading={busy === g.key} disabled={!!busy} onClick={() => void make(g)}>
              {g.rows[0]?.ad_hoc ? 'Open Ad hoc in Mia' : 'Make its campaign in Mia'}
            </Button>
          ) : null}
        </div>
      ))}
    </Card>
  )
}
