import { JobId, JobNames } from './job-names'
import { useEffect, useState } from 'react'
import { Button } from '../../../components/button'
import { useSession } from '../../../contexts/session-context'
import {
  fetchGooglePushPreview,
  fetchMetaPushPreview,
  patchPushConfig,
  pushChannelActionToGoogle,
  pushChannelActionToMeta,
} from '../../campaigns/services/campaign-api'
import type { PushCheck } from '../../campaigns/types'
import { jobRefusals } from '../../campaigns/utils/meta-push-jobs'
import * as api from '../api'
import { CopyButton } from './copy-button'
import type { AdFromPostPreview, BookedPost, LaunchJob, PostTimes } from '../types'
import { NeedsYou, channelLabel, day, phaseTag } from './parts'
import { cancelPost } from '../../posts/services/posts-api'

// Launching a job (plan §8.2), shown under its row on the Studio page (Studio and Launch are one page since 19 Oct;
// the old Launch tab was removed as dead code, review 26 Oct). A job is ready when Flex says so and its final artwork
// is linked. The PM takes it in (artwork + the link people land on), then launches it the way its channel allows:
// Meta and Google ads go up PAUSED through Mia's existing push (checked first), Facebook/Instagram posts are
// scheduled, and anything Mia can't publish yet is set up where it runs and marked launched here.

// One job's launch work (artwork, landing page, push / schedule / mark). `bare`: just the body, for the drop-down
// under the job's row on the Studio page (Studio and Launch are one page since 19 Oct).
// One push check per channel, shared by every job card on it: the check is per channel, and "Launch them" on N jobs
// fired N of the same check (review 26 Nov, E10). Kept 30 s; Check again, a take-in or a push reads afresh.
type Preview = Awaited<ReturnType<typeof fetchMetaPushPreview>> | Awaited<ReturnType<typeof fetchGooglePushPreview>>
const STRUCTURE_CHANGED = 'mia-push-structure-changed' // a channel's per-job / per-channel choice was saved
const PREVIEWS = new Map<string, { at: number; p: Promise<Preview> }>()
const PREVIEW_FOR_MS = 30_000
// Mia's suggested post times, one read per campaign for every post card (the backend reads Meta at most hourly)
const POST_TIMES = new Map<string, Promise<PostTimes | null>>()
const PLATFORM_NAME = { facebook: 'Facebook', instagram: 'Instagram' } as const

// The studio also linked Meta ad files on this post's Flex task: Mia offers that ad, made only on the PM's Yes (10 Dec)
function AdFromPost({ j, campaignId, busy, run }: {
  j: LaunchJob
  campaignId: string
  busy: string | null
  run: (label: string, fn: () => Promise<unknown>) => Promise<void>
}) {
  const { sessionId, activeWorkspace } = useSession()
  const tenantId = activeWorkspace?.tenant_id ?? ''
  const [seen, setSeen] = useState<AdFromPostPreview | null>(null)
  const [link, setLink] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [looking, setLooking] = useState(false)
  const o = j.ad_offer!
  if (o.made) return <p className="paragraph-xs text-secondary">Meta ad made from these files: {o.made}.</p>
  if (o.blocker) return <p className="paragraph-xs text-secondary">The studio also linked Meta ad files here. {o.blocker}</p>
  const look = async (url?: string) => {
    setLooking(true)
    setErr(null)
    try {
      const p = await api.adFromPost(sessionId!, tenantId, campaignId, { asset_id: j.asset_id, final_url: url || null }, true)
      setSeen(p)
      setLink(p.link)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Something went wrong')
    } finally {
      setLooking(false)
    }
  }
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-tertiary p-3">
      <p className="paragraph-xs">
        The studio also linked {o.linked ?? `${o.files} file${o.files === 1 ? '' : 's'}`} for a Meta ad on this Flex task. Mia can make
        that ad in {o.phase}&apos;s Meta ads, with no new studio work.
      </p>
      {seen ? (
        <>
          {seen.lines.map((l) => <p key={l} className="paragraph-xs text-secondary">{l}</p>)}
          {seen.word_lines.map((l) => <p key={l} className="paragraph-xs">{l}</p>)}
          <label className="paragraph-xs flex flex-col gap-1">
            Lands on
            <input className="rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm text-primary" value={link} onChange={(e) => setLink(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <Button size="sm" variant="primary" loading={busy === 'adpost'} disabled={!!busy || !link.trim()}
              onClick={() => void run('adpost', () => api.adFromPost(sessionId!, tenantId, campaignId,
                { asset_id: j.asset_id, final_url: link.trim(), file_ids: seen.file_ids, words: seen.words }, false))}>
              {`Yes, make ${seen.ad_name}`}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSeen(null)}>Not now</Button>
          </div>
        </>
      ) : (
        <div>
          <Button size="sm" loading={looking} onClick={() => void look()}>
            Make the Meta ad
          </Button>
        </div>
      )}
      {err ? (
        <div className="flex flex-col gap-1">
          <p className="paragraph-xs text-utility-warning-700">{err}</p>
          {/no landing|land on|link people land/i.test(err) ? (
            <div className="flex gap-2">
              <input className="flex-1 rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm text-primary" placeholder="https://…"
                value={link} onChange={(e) => setLink(e.target.value)} />
              <Button size="sm" variant="ghost" loading={looking} disabled={!link.trim()} onClick={() => void look(link.trim())}>Use this link</Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export function JobCard({ j, campaignId, onDone, bare = false }: { j: LaunchJob; campaignId: string; onDone: () => Promise<void>; bare?: boolean }) {
  const { sessionId, activeWorkspace } = useSession()
  const tenantId = activeWorkspace?.tenant_id ?? ''
  const isAdmin = ['owner', 'admin'].includes(activeWorkspace?.role ?? '') // the push route needs admin (C8)
  const [open, setOpen] = useState(j.state === 'ready' || j.state === 'taken_in')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [moveTo, setMoveTo] = useState('')
  const [link, setLink] = useState(j.final_url ?? '')
  const [creative, setCreative] = useState('')
  const [when, setWhen] = useState(() => (j.launch_date ? `${j.launch_date}T09:00` : ''))
  const [manualLink, setManualLink] = useState('')
  // where a caption that names no platform goes: the PM says (never Mia), 10 Dec
  const [platforms, setPlatforms] = useState<('facebook' | 'instagram')[]>([])
  const [postTimes, setPostTimes] = useState<PostTimes | null>(null)
  const posting = j.state === 'taken_in' && j.route === 'schedule'
  useEffect(() => {
    if (!posting || !sessionId || !tenantId) return
    let cached = POST_TIMES.get(campaignId)
    if (!cached) {
      cached = api.fetchPostTimes(sessionId, tenantId, campaignId).catch(() => null) // a suggestion is extra
      POST_TIMES.set(campaignId, cached)
    }
    let live = true
    void cached.then((t) => { if (live) setPostTimes(t) })
    return () => { live = false }
  }, [posting, sessionId, tenantId, campaignId])
  // the day a job worked outside Flex went out: its launch date if that has passed, else today (18 Nov)
  const [markDay, setMarkDay] = useState(() => {
    const today = new Date().toISOString().slice(0, 10)
    return j.launch_date && j.launch_date <= today ? j.launch_date : today
  })
  const [checks, setChecks] = useState<PushCheck[] | null>(null)
  const [pushCcy, setPushCcy] = useState<string | null>(null)
  const [advice, setAdvice] = useState<string[]>([]) // the check's warnings: not blocking, but worth a look
  const [typedBudget, setTypedBudget] = useState('') // in the ad account's currency, only when the plan's isn't it

  const run = async (label: string, fn: () => Promise<unknown>, after?: (out: unknown) => void) => {
    setBusy(label)
    setError(null)
    try {
      const out = await fn()
      PREVIEWS.delete(`${campaignId}:${j.action_id}`) // a take-in or push changes what the check says
      after?.(out)
      await onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong')
    } finally {
      setBusy(null)
    }
  }
  const takeIn = () =>
    run('take', () => api.launchAction(sessionId!, tenantId, campaignId, 'take-in', { asset_id: j.asset_id, final_url: link, creative: creative || null }))
  // The push check, by itself when a job ready to push opens (E34). Its own error line, so a failed check says so where
  // the Push button is, with Check again.
  const [checkError, setCheckError] = useState<string | null>(null)
  const [cta, setCta] = useState<string | null>(null) // the button the push gives the ad, read from the check
  const [autoChecked, setAutoChecked] = useState(false)
  // one Meta campaign per job, or one for the channel: Mia's pick from the client's own campaigns, changed here (11 Dec)
  const [structure, setStructure] = useState<'per_job' | 'per_channel' | null>(null)
  const chooseStructure = async (v: 'per_job' | 'per_channel') => {
    setBusy('check')
    try {
      await patchPushConfig(sessionId!, tenantId, campaignId, j.action_id, v === 'per_job' ? { structure: v, structure_linked: false } : { structure: v })
      setStructure(v) // saved: shown even if the check after it fails
      await check(true)
      // the choice is the whole channel's: its other job cards read the new check too (review 11 Dec)
      window.dispatchEvent(new CustomEvent(STRUCTURE_CHANGED, { detail: { key: `${campaignId}:${j.action_id}`, from: j.asset_id } }))
    } catch (e) {
      setCheckError(e instanceof Error ? e.message : 'something went wrong')
      setBusy(null)
    }
  }
  // a job with no end date in Flex: the person says how many days each runs, kept on the channel (14 Dec)
  const [runDays, setRunDays] = useState('')
  const daysOk = Number.isInteger(Number(runDays)) && Number(runDays) >= 2 && Number(runDays) <= 366
  const saveRunDays = async () => {
    const n = Number(runDays)
    if (!daysOk) return
    setBusy('check')
    try {
      await patchPushConfig(sessionId!, tenantId, campaignId, j.action_id, { run_days: n })
      await check(true)
      window.dispatchEvent(new CustomEvent(STRUCTURE_CHANGED, { detail: { key: `${campaignId}:${j.action_id}`, from: j.asset_id } }))
    } catch (e) {
      setCheckError(e instanceof Error ? e.message : 'something went wrong')
      setBusy(null)
    }
  }
  const check = async (fresh = false) => {
    setBusy('check')
    setCheckError(null)
    const k = `${campaignId}:${j.action_id}`
    const hit = PREVIEWS.get(k)
    try {
      let req: Promise<Preview>
      if (!fresh && hit && Date.now() - hit.at < PREVIEW_FOR_MS) req = hit.p
      else {
        req = j.route === 'meta'
          ? fetchMetaPushPreview(sessionId!, tenantId, campaignId, j.action_id)
          : fetchGooglePushPreview(sessionId!, tenantId, campaignId, j.action_id)
        PREVIEWS.set(k, { at: Date.now(), p: req })
        req.catch(() => PREVIEWS.delete(k)) // a failed read is never shared
      }
      const p = await req
      setChecks(p.errors)
      setAdvice(p.warnings ?? [])
      setPushCcy(p.currency ?? null)
      setStructure('structure' in p && p.structure ? p.structure : null)
      // the number saved for the channel, so it can be seen and changed (review 14 Dec)
      const kept = 'meta_push_config' in p ? Number((p.meta_push_config as Record<string, unknown> | null)?.run_days) : NaN
      if (Number.isInteger(kept) && kept >= 2) setRunDays(String(kept))
      if ('default_cta' in p && typeof p.default_cta === 'string') setCta(p.default_cta)
    } catch (e) {
      setCheckError(e instanceof Error ? e.message : 'something went wrong')
    } finally {
      setBusy(null)
    }
  }
  const canPush = j.state === 'taken_in' && (j.route === 'meta' || j.route === 'google')
  useEffect(() => {
    const onChange = (e: Event) => {
      const d = (e as CustomEvent<{ key: string; from: string }>).detail
      if (d?.key === `${campaignId}:${j.action_id}` && d.from !== j.asset_id && canPush) void check()
    }
    window.addEventListener(STRUCTURE_CHANGED, onChange)
    return () => window.removeEventListener(STRUCTURE_CHANGED, onChange)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId, j.action_id, j.asset_id, canPush])
  useEffect(() => {
    if (!canPush || autoChecked || !sessionId) return
    setAutoChecked(true)
    void check()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canPush, autoChecked, sessionId])
  const push = () => {
    const where = j.route === 'meta' ? 'Meta' : 'Google Ads'
    // how they go: one Meta campaign per job, or one for the channel (11 Dec), as Mia's check says
    // a note, so it comes with the check's advice, not its blockers (14 Dec: it was looked for among the blockers)
    const how = advice.find((w) => /^One Meta campaign (per job|for this channel)/.test(w))
    if (!window.confirm(`Push every ready ad on this ${channelLabel(j.channel)} channel to ${where} as PAUSED? Nothing runs until someone switches it on in ${where}.${how ? `\n\n${how}` : ''}${perJob && currencyClash && Number(typedBudget) > 0 ? `\n\nEach job gets the ${typedBudget} you typed as its own lifetime budget.` : ''}`)) return
    void run('push', async () => {
      // The workflow finishing is not the push working: Meta/Google can refuse a step and the result
      // comes back with success false, which used to read as "Pushed" (sweep 12 Nov).
      setNote(null)
      const typed = currencyClash && Number(typedBudget) > 0 ? Number(typedBudget) : undefined
      if (j.route === 'meta') {
        const opts = typed ? { lifetime_budget: typed } : {}
        let r
        try {
          r = await pushChannelActionToMeta(sessionId!, tenantId, campaignId, j.action_id, opts)
        } catch (e) {
          // the last push timed out, so Meta may have made it already (C7): the PM looks in Ads Manager, then says so
          const msg = e instanceof Error ? e.message : ''
          if (!/say you've checked/.test(msg)) throw e
          if (!window.confirm(`${msg}

Have you looked in Ads Manager and deleted any copy? OK pushes again.`)) return
          r = await pushChannelActionToMeta(sessionId!, tenantId, campaignId, j.action_id, { ...opts, checked_ads_manager: true })
        }
        const refused = jobRefusals(r)
        if (r?.per_job && !r.success) {
          throw new Error(`Meta refused every job: ${refused.join(' ')} Nothing is spending; anything it made is paused.`)
        }
        if (!r?.success) {
          const why = r?.stage === 'campaign' ? r.campaign : r?.stage === 'adset' ? r.adset : undefined
          // a step that never reported back isn't a refusal: its own message says to check Ads Manager (review 16 Nov)
          if (why?.error === 'timed_out' || why?.error === 'cut_off') throw new Error(why.message ?? 'Check Ads Manager before pushing again.')
          const reason = why?.message || why?.error
          throw new Error(`Meta refused the push at the ${r?.stage ?? 'first'} step${reason ? `: ${reason}` : ''}. Nothing is spending; anything it made is paused.`)
        }
        const made = r.ads_created ?? 0
        const tried = r.ads?.length ?? made
        // Meta didn't take a 9:16 file: that ad shows its feed file everywhere, said here (review 7 Dec)
        const feedOnly = (r.ads ?? []).filter(a => a.success && a.data?.placement_note).length
        const tall = feedOnly
          ? ` Meta didn't take the 9:16 file for ${feedOnly} ad${feedOnly === 1 ? '' : 's'}, so ${feedOnly === 1 ? 'it shows' : 'they show'} the feed file everywhere: check the placements in Ads Manager.`
          : ''
        setNote((refused.length
          ? `Pushed to Meta, paused, one campaign per job, except: ${refused.join(' ')}`
          : made < tried
          ? `Pushed to Meta, paused, but only ${made} of ${tried} ads were made. Check the others in Meta Ads Manager.`
          : `Pushed to Meta, paused. Switch it on there when you're ready.`) + tall)
      } else {
        const r = await pushChannelActionToGoogle(sessionId!, tenantId, campaignId, j.action_id,
          typed ? { daily_budget: typed } : {})
        if (!r?.success) {
          if (r?.error === 'timed_out' || r?.error === 'cut_off') throw new Error(r.message ?? 'Check Google Ads before pushing again.')
          const reason = r?.message || r?.error
          throw new Error(`Google Ads refused the push${reason ? `: ${reason}` : ''}. Nothing is spending; anything it made is paused.`)
        }
        setNote(`Pushed to ${where}, paused. Switch it on there when you're ready.`)
      }
    })
  }
  const schedule = () =>
    run('schedule', () =>
      api.launchAction(sessionId!, tenantId, campaignId, 'schedule', {
        // the time as typed: the client's own clock (Mia adds their zone), never the browser's (review 10 Dec)
        // platforms only while Mia asks where it goes: a stale tick never overrides what Flex names
        asset_id: j.asset_id, when, ...(j.posts?.ask_platforms && platforms.length ? { platforms } : {}),
      }),
    )
  const mark = () => run('mark', () => api.launchAction(sessionId!, tenantId, campaignId, 'mark', { asset_id: j.asset_id, link: manualLink || null }))
  const markLive = () =>
    run('mark', () => api.launchAction(sessionId!, tenantId, campaignId, 'mark', { asset_id: j.asset_id, link: manualLink || null, when: markDay }))
  // Mia's question when the job's name, Format or linked folder disagrees with its Channel in Flex: "it is what Flex
  // says" is answered here and kept on the job (14 Dec). The other answer is a change of Channel in Flex.
  const confirmChannel = () =>
    run('confirm', () => api.launchAction(sessionId!, tenantId, campaignId, 'confirm-channel', { asset_id: j.asset_id }), () => {
      // answered: the push check that held it reads again, here and on the channel's other cards (review 14 Dec)
      setChecks(null)
      setAutoChecked(false)
      window.dispatchEvent(new CustomEvent(STRUCTURE_CHANGED, { detail: { key: `${campaignId}:${j.action_id}`, from: j.asset_id } }))
    })
  // The other answer: the job belongs on another channel. Mia asks the job's lead in Flex to move it (a change
  // request); nothing moves until they accept, and the card then says it is waiting on them (14 Dec).
  const askChannelChange = () =>
    run('move', () => api.launchAction(sessionId!, tenantId, campaignId, 'ask-channel-change', { asset_id: j.asset_id, channel: moveTo }), (r) => {
      const out = r as { status?: string; to_label?: string; flex_said?: string | null } | undefined
      setNote(
        out?.status === 'refused'
          ? `Flex didn't take the request${out.flex_said ? `: ${out.flex_said}` : ''}. Change the Channel in Flex itself.`
          : out?.status === 'accepted'
            ? `Flex already has it on ${out.to_label}.`
            : out?.status === 'open'
              ? `Asked: the studio lead now has a request in Flex to move it to ${out.to_label}. Nothing has moved yet.`
              : `Saved. Mia sends the request to Flex on her next read${out?.flex_said ? ` (${out.flex_said})` : ''}.`,
      )
    })
  const notOnPage = () => run('unsure', () => api.launchAction(sessionId!, tenantId, campaignId, 'not-on-page', { asset_id: j.asset_id }))
  const unsure = j.launch?.unsure ?? []
  // The plan's budget is in another currency than the ad account's: the PM types it in the account's (review 16 Nov:
  // the block said "type it on this push" and there was nowhere to type it)
  const currencyClash = (checks ?? []).some((c) => c.code === 'budget_currency_mismatch')
  // asked while Mia waits for it, and still there afterwards so the number can be changed
  const askDays = j.route === 'meta' && (
    (checks ?? []).some((c) => c.code === 'no_run_days') || advice.some((w) => w.includes("the person's number for this channel"))
  )
  const perJob = j.route === 'meta' && structure === 'per_job' // from the check itself (the note is not a blocker)
  const blocking = (checks ?? []).filter(
    (c) => c.severity === 'block' && !(c.code === 'budget_currency_mismatch' && Number(typedBudget) > 0),
  )

  // A job worked outside Flex (in ClickUp, or made before the campaign moved): it goes out where the team runs it
  // (Brevo, LinkedIn...), so the PM marks it live here, with its link and the day, and Results track it (18 Nov). A job
  // set to live/running in ClickUp is marked live by Mia herself.
  const elsewhereBody = (
    <div className={`flex flex-col gap-2 ${bare ? '' : 'border-t border-secondary px-3 py-3'}`}>
      {j.state === 'launched' ? (
        <p className="paragraph-sm text-secondary">
          {j.launch.how === 'clickup' ? 'Live: set to live/running in ClickUp' : 'Marked live'}
          {j.launch.launched_at ? ` on ${day(j.launch.launched_at.slice(0, 10))}` : ''}
          {j.launch.launched_by && j.launch.how !== 'clickup' ? ` by ${j.launch.launched_by}` : ''}.
        </p>
      ) : (
        <>
          <p className="paragraph-xs text-secondary">
            {j.clickup_url ? 'Worked in ClickUp, not Flex' : 'Made outside Flex'}
            {j.stage_label ? ` (${j.stage_label})` : ''}. When it's out in {j.manual_where}, mark it live here so Mia
            tracks its results. Add its link there if it has one (a Brevo campaign, a post).
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1 paragraph-xs text-tertiary">
              Its link there (optional)
              <input className="rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm text-primary" value={manualLink}
                onChange={(e) => setManualLink(e.target.value)} placeholder="https://…" />
            </label>
            <label className="flex flex-col gap-1 paragraph-xs text-tertiary">
              Went out on
              <input type="date" className="rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm text-primary"
                value={markDay} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setMarkDay(e.target.value)} />
            </label>
            <Button size="sm" variant="primary" loading={busy === 'mark'} disabled={!markDay} onClick={() => void markLive()}>
              Mark as live
            </Button>
          </div>
        </>
      )}
      {j.launch?.link ? (
        <a href={j.launch.link} target="_blank" rel="noreferrer" className="self-start paragraph-xs underline text-primary">
          Where it runs ↗
        </a>
      ) : null}
      {j.clickup_url ? (
        <a href={j.clickup_url} target="_blank" rel="noreferrer" className="self-start paragraph-xs underline text-primary">
          Open in ClickUp ↗
        </a>
      ) : null}
      {error ? <p className="paragraph-xs text-utility-warning-700">{error}</p> : null}
    </div>
  )

  // What the ad looks like, for a job ready to push: its picture, headline and text (E34: a raw S3 link, the full UTM
  // link and cut-off words were shown instead)
  const images = [
    ...j.artwork.filter((a) => /image|png|jpe?g|webp|gif/i.test(a.kind) || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(a.url)).map((a) => a.url),
    ...(j.creative ?? '').split('\n').map((x) => x.trim()).filter((x) => /^https?:\/\//i.test(x)),
  ].filter((u, i, all) => all.indexOf(u) === i)
  const pushable = canPush
  const flexBody = (
    <div className={`flex flex-col gap-3 ${bare ? '' : 'border-t border-secondary px-3 py-3'}`}>
          {pushable && j.route === 'meta' ? (
            <AdPreview images={images} headline={j.words?.headline ?? null} text={j.words?.text ?? null} cta={cta} />
          ) : null}

          {!(pushable && j.route === 'meta') && j.artwork.length ? (
            <div className="flex flex-col gap-1">
              <p className="label-xs text-secondary">Artwork from the studio</p>
              <ul className="flex flex-wrap gap-2">
                {j.artwork.map((a) => (
                  <li key={a.url}>
                    <a href={a.url} target="_blank" rel="noreferrer"
                      className="inline-flex items-center rounded-md border border-brand px-2 py-0.5 paragraph-xs text-brand-secondary hover:bg-brand-primary">
                      {a.title || a.kind} ({a.kind}) ↗
                    </a>
                    {a.measured ? (
                      <p className="paragraph-xs text-tertiary mt-0.5">
                        {a.width}×{a.height}
                        {a.ratio ? ` (${a.ratio})` : ''}: {a.fits}
                      </p>
                    ) : a.measured === false && a.why ? (
                      <p className="paragraph-xs text-tertiary mt-0.5">Size not read: {a.why}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
              {j.figma_only ? (
                <NeedsYou>Only a Figma link: ad platforms need the exported file. Add a Drive link in Flex, or paste an image link below.</NeedsYou>
              ) : null}
            </div>
          ) : pushable && j.route === 'meta' ? null : j.state !== 'in_studio' && j.creative ? (
            // The artwork came in through Mia (pasted, or from the job's Drive folder): its pictures, never the raw
            // storage links (E34)
            images.length ? (
              <ul className="flex flex-wrap gap-2">
                {images.map((u) => (
                  <li key={u}>
                    <a href={u} target="_blank" rel="noreferrer" title="Open the full size">
                      <img src={u} alt="" loading="lazy" className="h-24 w-auto rounded-md border border-secondary object-cover" />
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="paragraph-xs text-secondary [overflow-wrap:anywhere]">Artwork added in Mia: {j.creative}</p>
            )
          ) : j.search && j.state === 'ready' ? (
            <p className="paragraph-sm text-secondary">A search ad is its headlines and descriptions, so there's no file: add the page people land on.</p>
          ) : j.no_file && j.state === 'ready' ? (
            <NeedsYou>Done in Flex, but no file came back with it. Put it in the job's _Delivery folder on Drive, or paste its link below.</NeedsYou>
          ) : j.state !== 'in_studio' ? (
            <NeedsYou>No artwork linked in Flex yet.</NeedsYou>
          ) : null}
          {j.state === 'in_studio' ? (
            <p className="paragraph-sm text-secondary">
              At the studio: <span className="text-primary">{j.stage_label ?? 'Open'}</span>. It comes back here by itself once
              the studio has finished it and its files are in.
            </p>
          ) : null}

          {j.state === 'ready' ? (
            <div className="flex flex-col gap-2">
              {!j.search && (j.figma_only || !j.usable_artwork.length) ? (
                <label className="flex flex-col gap-1 paragraph-xs text-tertiary">
                  Image or video link (direct, or a Drive file)
                  <input className="rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm text-primary" value={creative}
                    onChange={(e) => setCreative(e.target.value)} placeholder="https://drive.google.com/file/d/…" />
                </label>
              ) : null}
              {j.route === 'schedule' ? null : (
                <label className="flex flex-col gap-1 paragraph-xs text-tertiary">
                  The link people land on
                  <input className="rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm text-primary" value={link}
                    onChange={(e) => setLink(e.target.value)} placeholder="https://… the page people land on (Mia adds the UTM tags)" />
                </label>
              )}
              <Button size="sm" variant="primary" className="self-start" loading={busy === 'take'} onClick={() => void takeIn()}>
                {j.search ? 'Take it in' : 'Use this artwork'}
              </Button>
            </div>
          ) : null}

          {j.route === 'meta' && (j.state === 'ready' || j.state === 'taken_in') ? (
            <AdWords
              key={`${j.asset_id}:${j.words?.headline ?? ''}:${j.words?.text ?? ''}`}
              words={j.words ?? null}
              saving={busy === 'words'}
              onSave={(w) => run('words', () => api.saveAdWords(sessionId!, tenantId, campaignId, j.asset_id, w), () => {
                setChecks(null) // new words: Mia checks again by herself
                setAutoChecked(false)
              })}
            />
          ) : null}

          {(j.route === 'meta' || j.route === 'google') && j.state === 'taken_in' && !j.open?.ad ? (
            <AdLink
              key={`${j.asset_id}:${j.final_url ?? ''}`}
              link={j.final_url ?? null}
              saving={busy === 'link'}
              onSave={(l) => run('link', () => api.saveAdLink(sessionId!, tenantId, campaignId, j.asset_id, l), () => {
                setChecks(null) // a new link: Mia checks again by herself
                setAutoChecked(false)
              })}
            />
          ) : null}

          {pushable ? (
            // Mia checks by herself when this opens, and Push lights only once nothing blocks it (E34: "Push" led
            // before any check had run)
            <div className="flex flex-col gap-2">
              {busy === 'check' || (!checks && !checkError) ? (
                <p className="paragraph-sm text-tertiary">Mia is checking the ad before it goes up…</p>
              ) : checkError ? (
                <p className="flex flex-wrap items-center gap-2 paragraph-sm text-utility-warning-700">
                  Mia couldn't check it: {checkError}
                  <Button size="sm" onClick={() => void check(true)}>Check again</Button>
                </p>
              ) : blocking.length ? (
                <p className="paragraph-sm text-primary">Before it can go up:</p>
              ) : (
                <p className="paragraph-sm text-utility-success-700">Ready to push. It goes up paused; nothing runs until someone switches it on.</p>
              )}
              {currencyClash ? (
                <label className="flex flex-wrap items-center gap-2 paragraph-xs text-secondary">
                  {/* one Meta campaign per job: the number typed is each job's own, never shared out (review 11 Dec) */}
                  {j.route === 'meta' ? 'Lifetime' : 'Daily'} budget{perJob ? ' for each job' : ''} in {pushCcy ?? "the account's currency"}
                  <input
                    type="number"
                    min={0}
                    value={typedBudget}
                    onChange={(e) => setTypedBudget(e.target.value)}
                    className="w-32 rounded-lg border border-secondary bg-primary px-2 py-1 paragraph-xs text-primary"
                  />
                </label>
              ) : null}
              {askDays && isAdmin ? (
                <label className="flex flex-wrap items-center gap-2 paragraph-xs text-secondary">
                  Days each job with no end date runs
                  <input
                    type="number"
                    min={2}
                    max={366}
                    step={1}
                    value={runDays}
                    onChange={(e) => setRunDays(e.target.value)}
                    className="w-20 rounded-lg border border-secondary bg-primary px-2 py-1 paragraph-xs text-primary"
                  />
                  <Button size="sm" disabled={busy !== null || !daysOk} onClick={() => void saveRunDays()}>Save</Button>
                </label>
              ) : null}
              {j.route === 'meta' && structure && isAdmin ? (
                <label className="flex flex-wrap items-center gap-2 paragraph-xs text-secondary">
                  In Meta these go as
                  <select
                    value={structure}
                    disabled={busy !== null}
                    onChange={(e) => void chooseStructure(e.target.value as 'per_job' | 'per_channel')}
                    className="rounded-lg border border-secondary bg-primary px-2 py-1 paragraph-xs text-primary"
                  >
                    <option value="per_job">a campaign for each job</option>
                    <option value="per_channel">one campaign for the channel</option>
                  </select>
                </label>
              ) : null}
              {checks ? (
                blocking.length ? (
                  <ul className="paragraph-xs text-utility-warning-700 flex flex-col gap-0.5">
                    {blocking.map((c, i) =>
                      c.code === 'ad_countries_unset' ? (
                        <li key={c.code}>
                          <CountriesQuestion
                            message={c.message}
                            suggest={c.suggest ?? []}
                            onSave={(list) => void run('countries', () => api.saveAdCountries(sessionId!, tenantId, list)).then(() => check())}
                            saving={busy === 'countries'}
                          />
                        </li>
                      ) : (
                        <li key={`${c.code}-${i}`}>⚠ {c.message}</li>
                      ),
                    )}
                  </ul>
                ) : advice.length ? (
                  // warnings used to be dropped, and this said "All checks pass" over them (sweep D6)
                  <ul className="flex flex-col gap-0.5 paragraph-xs text-secondary">
                    {advice.map((w) => (
                      <li key={w}>• {w}</li>
                    ))}
                  </ul>
                ) : null
              ) : null}
              {!isAdmin ? (
                // the push and the countries need an admin or owner: said here, not at the last press (review 26 Nov, C8)
                <p className="paragraph-xs text-utility-warning-700">
                  Only a workspace admin or owner can push ads. Ask one to press Push, or set it up yourself in Ads Manager.
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <Button size="md" variant="primary" loading={busy === 'push'} disabled={!isAdmin || !checks || !!blocking.length || busy === 'check'} onClick={push}>
                  Push to {j.route === 'meta' ? 'Meta' : 'Google'}, paused
                </Button>
                {/* The PM built the ad in Ads Manager themselves: it still counts as launched (live test 18 Oct). */}
                <Button size="md" loading={busy === 'mark'} onClick={mark}>
                  I set it up myself
                </Button>
              </div>
            </div>
          ) : null}

          {unsure.length ? (
            // Facebook may already have this post: never booked blind (review 26 Oct); the PM checks the Page
            <div className="flex flex-col gap-2">
              <NeedsYou>
                Mia couldn’t tell whether Facebook or Instagram took {unsure.length === 1 ? 'a post' : `${unsure.length} posts`} for
                this job. Check the Page’s scheduled posts first.
              </NeedsYou>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" loading={busy === 'unsure'} onClick={() => void notOnPage()}>
                  It’s not on the Page: book it again
                </Button>
                <Button size="sm" variant="ghost" loading={busy === 'mark'} onClick={() => void mark()}>
                  It’s there: mark it launched
                </Button>
              </div>
            </div>
          ) : null}

          {j.linked?.note ? <p className="paragraph-xs text-secondary">{j.linked.note}</p> : null}
          {j.channel_clash && j.state !== 'launched' ? (
            <div className="flex flex-col items-start gap-2">
              <NeedsYou>{j.channel_clash}</NeedsYou>
              {j.channel_move?.asked ? null : (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" loading={busy === 'confirm'} disabled={busy !== null} onClick={() => void confirmChannel()}>
                    {/organic/.test(j.channel) ? "It's a post, as Flex says" : "It's a paid ad, as Flex says"}
                  </Button>
                  {j.channel_move?.options.length ? (
                    <label className="flex flex-wrap items-center gap-2 paragraph-xs text-secondary">
                      or it belongs on
                      <select
                        value={moveTo}
                        disabled={busy !== null}
                        onChange={(e) => setMoveTo(e.target.value)}
                        className="rounded-lg border border-secondary bg-primary px-2 py-1 paragraph-xs text-primary"
                      >
                        <option value="">choose a channel</option>
                        {j.channel_move.options.map((o) => (
                          <option key={o.key} value={o.key}>{o.label}</option>
                        ))}
                      </select>
                      <Button size="sm" variant="ghost" loading={busy === 'move'} disabled={busy !== null || !moveTo} onClick={() => void askChannelChange()}>
                        Ask the studio to move it
                      </Button>
                    </label>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}
          {j.push_refused && j.state !== 'launched' ? <NeedsYou>{j.push_refused}</NeedsYou> : null}
          {j.made_from ? <p className="paragraph-xs text-secondary">Made from {j.made_from}&apos;s files in Flex (no new studio work).</p> : null}
          {j.ad_offer ? (
            <AdFromPost j={j} campaignId={campaignId} busy={busy} run={run} />
          ) : null}

          {posting && !unsure.length ? (
            <PostSchedule j={j} when={when} setWhen={setWhen} platforms={platforms} setPlatforms={setPlatforms}
              times={postTimes} busy={busy === 'schedule'} onSchedule={() => void schedule()} />
          ) : null}

          {j.state === 'taken_in' && j.route === 'manual' ? (
            <div className="flex flex-col gap-2">
              <p className="paragraph-xs text-secondary">
                Mia can't publish to {j.manual_where} yet. Set it up there with this artwork and words, then mark it launched so
                the results can be tracked.
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex min-w-0 flex-1 flex-col gap-1 paragraph-xs text-tertiary">
                  Its link there (optional)
                  <input className="rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm text-primary" value={manualLink}
                    onChange={(e) => setManualLink(e.target.value)} placeholder="https://…" />
                </label>
                <Button size="sm" variant="primary" loading={busy === 'mark'} onClick={() => void mark()}>
                  Mark as launched
                </Button>
              </div>
            </div>
          ) : null}

          {j.open?.ad || j.open?.campaign ? (
            <p className="flex flex-wrap gap-3 paragraph-xs">
              {j.open.ad ? <a href={j.open.ad} target="_blank" rel="noreferrer" className="underline text-primary">Open the ad in Ads Manager ↗</a> : null}
              {j.open.campaign ? <a href={j.open.campaign} target="_blank" rel="noreferrer" className="underline text-primary">Open its campaign ↗</a> : null}
            </p>
          ) : null}
          {j.posts?.booked_now?.length ? (
            <BookedPosts posts={j.posts.booked_now} busy={busy}
              onCancel={(postId) => void run(`cancel-${postId}`, () => cancelPost(sessionId!, tenantId, postId))} />
          ) : null}
          {j.state !== 'launched' && j.posts?.unbooked_note ? <NeedsYou>{j.posts.unbooked_note}</NeedsYou> : null}
          {j.state === 'launched' && j.launch.link ? (
            <a href={j.launch.link} target="_blank" rel="noreferrer" className="self-start paragraph-xs underline text-primary">
              Where it runs ↗
            </a>
          ) : null}
          {note ? <p className="paragraph-xs text-utility-success-700">{note}</p> : null}
          {error ? <p className="paragraph-xs text-utility-warning-700">{error}</p> : null}
          {/* the link with Mia's tracking and the job's names, on tap (E34: spelt out on the card before) */}
          {(j.final_url && j.state !== 'ready') || j.names ? (
            <details className="paragraph-xs text-tertiary">
              <summary className="cursor-pointer select-none hover:text-secondary">Link and names</summary>
              <div className="mt-1 flex flex-col gap-1">
                {j.final_url && j.state !== 'ready' ? (
                  <p className="flex flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
                    Tracked link: <span className="text-secondary">{j.final_url}</span>
                    <CopyButton value={j.final_url} label="Copy link" />
                  </p>
                ) : null}
                {j.launch?.link_note ? <p>{j.launch.link_note}</p> : null}
                <JobNames names={j.names} />
              </div>
            </details>
          ) : null}
    </div>
  )
  const body = j.route === 'elsewhere' ? elsewhereBody : flexBody
  if (bare) return body
  return (
    <li className="rounded-xl border border-secondary bg-primary">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-secondary">
        <span className="min-w-0 flex-1 paragraph-sm text-primary">
          {j.name}
          {j.job_no ? <span className="ml-1.5 paragraph-xs text-tertiary tabular-nums">{j.job_no}</span> : null}
          <JobId id={j.job_id} />
        </span>
        <span className="paragraph-xs text-tertiary">
          {phaseTag(j.phase)}{channelLabel(j.channel)}
        </span>
        <span className="paragraph-xs text-tertiary whitespace-nowrap">goes live {day(j.launch_date)}</span>
        {j.state === 'in_studio' ? <span className="paragraph-xs text-secondary">In Flex: {j.stage_label ?? 'Open'}</span> : null}
        {j.state === 'elsewhere' ? <span className="paragraph-xs text-secondary">{j.stage_label ?? 'Not in Flex'}</span> : null}
        {j.state === 'ready' && j.no_file ? <span className="paragraph-xs text-utility-warning-700">Done in Flex, no file yet</span> : null}
        {j.state === 'launched' ? (
          <span className="label-xs text-utility-success-700 whitespace-nowrap">
            ✓ {j.launch.how === 'scheduled' ? 'scheduled' : j.launch.how === 'manual' ? 'launched' : j.launch.how === 'clickup' ? 'live (ClickUp)' : j.launch.how === 'flex' ? 'live (Flex)' : 'pushed, paused'}
          </span>
        ) : null}
        <span className="paragraph-xs text-tertiary">{open ? '▴' : '▾'}</span>
      </button>
      {open ? body : null}
    </li>
  )
}


// What the Meta ad will look like (E34): the picture (each size, when there are several), the text above it and the
// headline under it, as in the feed. Missing words show as a gap to fill, never as blank.
// A Facebook / Instagram post: each post's words and where it goes (the job's captions in Flex now), the day from Flex,
// the time the PM picks with Mia's suggestion beside it, and Facebook / Instagram when Flex names neither (10 Dec).
function PostSchedule({ j, when, setWhen, platforms, setPlatforms, times, busy, onSchedule }: {
  j: LaunchJob; when: string; setWhen: (v: string) => void
  platforms: ('facebook' | 'instagram')[]; setPlatforms: (v: ('facebook' | 'instagram')[]) => void
  times: PostTimes | null; busy: boolean; onSchedule: () => void
}) {
  const p = j.posts
  const chosen = p?.ask_platforms ? platforms : [...new Set((p?.plan ?? []).map((x) => x.platform))]
  const blocked = !!p?.problem && !p.ask_platforms
  const tips = chosen.map((k) => times?.suggested?.[k] ? { k, ...times.suggested[k]! } : null).filter(Boolean) as
    { k: 'facebook' | 'instagram'; hour: number; why: string }[]
  const applyTip = (hour: number) => setWhen(`${(when || `${j.launch_date ?? ''}T09:00`).slice(0, 10)}T${String(hour).padStart(2, '0')}:00`)
  return (
    <div className="flex flex-col gap-2">
      {p?.flex_note ? <p className="paragraph-xs text-tertiary">{p.flex_note}</p> : null}
      {blocked ? <NeedsYou>{p!.problem}</NeedsYou> : null}
      {(p?.ask_platforms ? p.unnamed : []).map((text, i) => (
        <div key={`unnamed-${i}`} className="rounded-md border border-secondary px-2 py-1">
          <p className="paragraph-sm whitespace-pre-wrap text-primary">{text}</p>
        </div>
      ))}
      {(p?.ask_platforms ? [] : p?.plan ?? []).map((x) => (
        <div key={`${x.platform}-${x.n}`} className="rounded-md border border-secondary px-2 py-1">
          <p className="paragraph-xs text-tertiary">
            {PLATFORM_NAME[x.platform]}{x.n > 1 ? ` (post ${x.n}, a day later)` : ''}{x.booked ? ' · already booked, stays at its time' : ''}
          </p>
          <p className="paragraph-sm whitespace-pre-wrap text-primary">{x.text}</p>
        </div>
      ))}
      {p?.ask_platforms ? (
        <div className="flex flex-col gap-1">
          <p className="paragraph-xs text-secondary">Flex doesn’t say where this caption goes. Post it on:</p>
          <div className="flex gap-3">
            {p.offered.map((k) => (
              <label key={k} className="flex items-center gap-1 paragraph-sm text-primary">
                <input type="checkbox" checked={platforms.includes(k)}
                  onChange={(e) => setPlatforms(e.target.checked ? [...platforms, k] : platforms.filter((x) => x !== k))} />
                {PLATFORM_NAME[k]}
              </label>
            ))}
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 paragraph-xs text-tertiary">
          Post on, their time{times?.timezone ? ` (${times.timezone})` : ''}{j.launch_date ? ` · go-live in Flex: ${day(j.launch_date)}` : ''}
          <input type="datetime-local" className="rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm text-primary"
            value={when} onChange={(e) => setWhen(e.target.value)} />
        </label>
        <Button size="sm" variant="primary" loading={busy} disabled={!when || blocked || !chosen.length} onClick={onSchedule}>
          Schedule on {chosen.length ? chosen.map((k) => PLATFORM_NAME[k]).join(' and ') : 'Facebook / Instagram'}
        </Button>
      </div>
      {tips.map((t) => (
        <p key={t.k} className="paragraph-xs text-secondary">
          Mia suggests {String(t.hour).padStart(2, '0')}:00 for {PLATFORM_NAME[t.k]}: {t.why}.{' '}
          <button type="button" className="underline" onClick={() => applyTip(t.hour)}>Use it</button>
        </p>
      ))}
    </div>
  )
}

// A campaign post Mia booked: when, who holds it, a link to see it, and Cancel. Agency has no Posts page, so this is
// where a booked post is seen and stopped (test run 10 Dec). Cancelling frees the job to be booked again.
function BookedPosts({ posts, busy, onCancel }: { posts: BookedPost[]; busy: string | null; onCancel: (postId: string) => void }) {
  const [asking, setAsking] = useState<string | null>(null) // Cancel asks once before it stops the post
  return (
    <div className="flex flex-col gap-1">
      <p className="paragraph-xs text-tertiary">Booked posts</p>
      {posts.map((x) => (
        <div key={x.post_id} className="flex flex-wrap items-center gap-2 rounded-md border border-secondary px-2 py-1 paragraph-xs">
          <span className="text-primary">{PLATFORM_NAME[x.platform as 'facebook' | 'instagram'] ?? x.platform}</span>
          <span className="text-secondary">
            {x.at ? new Date(x.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''}
            {' · '}{x.status === 'scheduled' ? (x.held_by === 'facebook' ? 'in Facebook’s queue' : 'Mia posts it at the time') : x.status}
          </span>
          {x.planner ? <a href={x.planner} target="_blank" rel="noreferrer" className="underline text-primary">See it in Meta’s Planner ↗</a> : null}
          {x.link ? <a href={x.link} target="_blank" rel="noreferrer" className="underline text-primary">Open the post ↗</a> : null}
          {x.can_cancel && asking !== x.post_id ? (
            <Button size="sm" variant="ghost" onClick={() => setAsking(x.post_id)}>Cancel this post</Button>
          ) : null}
          {x.can_cancel && asking === x.post_id ? (
            <>
              <span className="text-secondary">
                {posts.filter((y) => y.can_cancel).length === 1
                  ? 'It won’t go out, and the job can be booked again.'
                  : 'It won’t go out. The job’s other posts stay booked.'}
              </span>
              <Button size="sm" variant="primary" loading={busy === `cancel-${x.post_id}`}
                onClick={() => { setAsking(null); onCancel(x.post_id) }}>Yes, cancel it</Button>
              <Button size="sm" variant="ghost" onClick={() => setAsking(null)}>Keep it</Button>
            </>
          ) : null}
        </div>
      ))}
    </div>
  )
}

function AdPreview({ images, headline, text, cta }: { images: string[]; headline: string | null; text: string | null; cta: string | null }) {
  const button = cta ? cta.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : null
  return (
    <div className="w-full max-w-sm overflow-hidden rounded-xl border border-secondary bg-primary">
      <p className="px-3 pt-3 paragraph-sm text-primary whitespace-pre-line [overflow-wrap:anywhere]">
        {text || <span className="text-utility-warning-700">No ad text yet</span>}
      </p>
      {images.length ? (
        <div className="mt-2 flex gap-1 overflow-x-auto bg-secondary">
          {images.map((u) => (
            <a key={u} href={u} target="_blank" rel="noreferrer" className="shrink-0" title="Open the full size">
              <img src={u} alt="" loading="lazy" className={`${images.length > 1 ? 'h-48' : 'max-h-80 w-full'} object-contain`} />
            </a>
          ))}
        </div>
      ) : (
        <p className="mt-2 bg-secondary px-3 py-6 text-center paragraph-xs text-tertiary">The picture shows here once it's in</p>
      )}
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <p className="min-w-0 label-sm text-primary [overflow-wrap:anywhere]">
          {headline || <span className="text-utility-warning-700">No headline yet</span>}
        </p>
        {button ? <span className="shrink-0 rounded-md bg-secondary px-2 py-1 label-xs text-secondary">{button}</span> : null}
      </div>
    </div>
  )
}

// Where the client's ads run: asked once, the first time a push is checked, pre-filled from the ad account, saved for
// the workspace (flow review L3, 23 Nov: every push targeted South Africa). Two-letter codes: ZA, GB, US.
function CountriesQuestion({ message, suggest, onSave, saving }: {
  message: string
  suggest: string[]
  onSave: (countries: string[]) => void
  saving: boolean
}) {
  const [typed, setTyped] = useState(suggest.join(', '))
  const list = typed.split(/[\s,;]+/).map((x) => x.trim().toUpperCase()).filter(Boolean)
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-secondary bg-primary p-2 text-primary">
      <span>{message}</span>
      <span className="flex flex-wrap items-center gap-2">
        <input
          aria-label="Countries the ads run in"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="ZA"
          className="w-40 rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm uppercase"
        />
        <Button size="sm" variant="primary" loading={saving} disabled={!list.length} onClick={() => onSave(list)}>
          Save for this client
        </Button>
      </span>
    </div>
  )
}


// The link people land on, for an ad whose files are in (11 Dec): set or changed here until it is pushed. Flex has no
// field for it; Mia adds the tracking tags.
function AdLink({ link, saving, onSave }: { link: string | null; saving: boolean; onSave: (l: string) => void }) {
  const missing = !link
  const [open, setOpen] = useState(missing)
  const [value, setValue] = useState(link ?? '')
  if (!open) {
    return (
      // the link itself is on the card's "Tracked link" line: only the way to change it here
      <button type="button" className="self-start paragraph-xs text-tertiary underline hover:text-primary" onClick={() => setOpen(true)}>
        Change the link people land on
      </button>
    )
  }
  return (
    <div className={`flex flex-col gap-2 rounded-lg border p-2 ${missing ? 'border-utility-warning-300' : 'border-secondary'}`}>
      <label className="flex flex-col gap-1 paragraph-xs text-secondary">
        The link people land on{missing ? ': the push needs it' : ''}
        <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://… (Mia adds the tracking tags)"
          className="rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm text-primary" />
      </label>
      <span className="flex gap-2">
        <Button size="sm" variant="primary" loading={saving} disabled={!value.trim()} onClick={() => onSave(value.trim())}>
          Save link
        </Button>
        {!missing ? (
          <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        ) : null}
      </span>
    </div>
  )
}

// The ad's words as the push uses them (23 Nov): one quiet line when they're there, the two boxes open when one is
// missing (a job added by hand or from ClickUp has none, and the push blocks on that).
function AdWords({ words, saving, onSave }: {
  words: {
    headline: string | null
    text: string | null
    text_from?: string | null
    text_choices?: { label: string; text: string }[]
  } | null
  saving: boolean
  onSave: (w: { headline: string; text?: string }) => void
}) {
  const missing = !words?.headline || !words?.text
  const [open, setOpen] = useState(missing)
  const [headline, setHeadline] = useState(words?.headline ?? '')
  const [text, setText] = useState(words?.text ?? '')
  if (!open) {
    return (
      <p className="paragraph-xs text-tertiary [overflow-wrap:anywhere]">
        Ad words: <span className="text-primary">{words?.headline}</span> · {words?.text?.slice(0, 80)}
        {(words?.text?.length ?? 0) > 80 ? '…' : ''}{' '}
        {words?.text_from ? "(the studio's caption in Flex) " : ''}
        <button type="button" className="underline hover:text-primary" onClick={() => setOpen(true)}>
          Edit
        </button>
      </p>
    )
  }
  return (
    <div className={`flex flex-col gap-2 rounded-lg border p-2 ${missing ? 'border-utility-warning-300' : 'border-secondary'}`}>
      <p className="label-xs text-secondary">Ad words{missing ? ': the push needs both' : ''}</p>
      <label className="flex flex-col gap-1 paragraph-xs text-secondary">
        Headline
        <input value={headline} maxLength={200} onChange={(e) => setHeadline(e.target.value)}
          className="rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm text-primary" />
      </label>
      <label className="flex flex-col gap-1 paragraph-xs text-secondary">
        Ad text
        <textarea value={text} rows={3} onChange={(e) => setText(e.target.value)}
          className="rounded-md border border-secondary bg-primary px-2 py-1 paragraph-sm text-primary" />
      </label>
      {words?.text_from && text === (words?.text ?? '') ? (
        <p className="paragraph-xs text-tertiary">This is {words.text_from}.</p>
      ) : null}
      {words?.text_choices?.length ? (
        <div className="flex flex-col gap-1">
          <p className="paragraph-xs text-secondary">
            The studio's captions for this job in Flex. Which one is the ad's text?
          </p>
          {words.text_choices.map((c, i) => (
            <button key={`${c.label}-${i}`} type="button" onClick={() => setText(c.text)}
              className="rounded-md border border-secondary px-2 py-1 text-left paragraph-xs text-primary hover:bg-secondary [overflow-wrap:anywhere]">
              <span className="text-secondary">{c.label}:</span> {c.text.slice(0, 160)}{c.text.length > 160 ? '…' : ''}
            </button>
          ))}
        </div>
      ) : null}
      <span className="flex gap-2">
        <Button size="sm" variant="primary" loading={saving} disabled={!headline.trim() || !text.trim()}
          // the studio's caption left as it is isn't sent: the job keeps following Flex, whatever Flex has by now
          onClick={() => onSave(words?.text_from && text === (words?.text ?? '') ? { headline } : { headline, text })}>
          Save words
        </Button>
        {!missing ? (
          <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        ) : null}
      </span>
    </div>
  )
}

