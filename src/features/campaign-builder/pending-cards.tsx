import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useBuild } from './use-build'
import { chatCards, type Pending } from './pending'
import { clearTrackerCache } from '../campaign/services/campaign-tracker-service'

/** Mia's waiting changes, each with Apply / Not now. The campaign page's chat and the home chat (with a builder
 *  campaign picked in the KPI table, 27 Nov) show the same cards. */
export function PendingCardList({
  pending,
  busy,
  cardError,
  onApply,
  onDrop,
  onPress,
  campaignName,
}: {
  pending: Pending[]
  busy: string | null
  cardError: (id: string) => string | null
  onApply?: (id: string) => unknown
  onDrop?: (id: string) => unknown
  onPress?: () => void
  // said on each card in the home chat, where the campaign isn't on screen
  campaignName?: string
}) {
  return (
    <>
      {pending.map((p) => (
        <div key={p.id} className="flex flex-col gap-2 rounded-xl border border-brand bg-brand-primary px-3 py-2">
          <p className="label-xs text-brand-secondary">
            Mia proposes{campaignName ? ` · ${campaignName}` : ''}
            {p.about ? ` · for ${p.about}` : ''}
          </p>
          <ul className="flex flex-col gap-1 paragraph-sm text-primary">
            {p.summary.map((line, k) => (
              <li key={k} className="[overflow-wrap:anywhere]">{line}</li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!!busy}
              className="rounded-lg bg-brand-solid px-3 py-1.5 paragraph-sm text-primary-onbrand disabled:opacity-50"
              onClick={() => {
                onPress?.()
                void onApply?.(p.id)
              }}
            >
              Apply
            </button>
            <button
              type="button"
              disabled={!!busy}
              className="rounded-lg border border-secondary px-3 py-1.5 paragraph-sm text-primary disabled:opacity-50"
              onClick={() => {
                onPress?.()
                void onDrop?.(p.id)
              }}
            >
              Not now
            </button>
          </div>
          {cardError(p.id) ? (
            <p role="alert" className="rounded-lg border border-error bg-error-primary px-3 py-2 paragraph-sm text-error">
              {cardError(p.id)}
            </p>
          ) : null}
        </div>
      ))}
    </>
  )
}

/** The home chat with a builder campaign picked: that campaign's waiting cards under the replies, read again after
 *  each reply (the reply may have made one), and a link to its page. Nothing shows while nothing waits. */
export function HomeCampaignCards({
  campaignId,
  campaignName,
  replies,
  onDates,
}: {
  campaignId: string
  campaignName: string
  // the chat's message count: a new reply reads the cards again
  replies: number
  // the campaign's dates after an Apply (an extension moves them)
  onDates?: (start: string | null, end: string | null) => void
}) {
  const build = useBuild(campaignId, { kpis: false })
  const { refetch } = build
  useEffect(() => {
    if (replies > 0) void refetch()
  }, [replies, refetch])

  const cards = chatCards(build.state?.pending ?? [])
  // what the last press did, said until the next reply (browser test 30 Nov: the card just vanished on Apply)
  const [done, setDone] = useState<{ text: string; at: number } | null>(null)
  const press = (verb: 'Applied' | 'Not now', act: (id: string) => Promise<unknown>) => async (id: string) => {
    const card = cards.find((p) => p.id === id)
    const out = await act(id)
    if (out === undefined) return
    // the card's first line, and how many more (a targets or file card has many; all of them read as a wall)
    const lines = card?.summary ?? []
    const more = lines.length > 1 ? ` (and ${lines.length - 1} more)` : ''
    setDone({ text: `${verb}: ${lines[0] ?? 'the change'}${more}`, at: replies })
    if (verb === 'Applied') {
      // the change may move the campaign's dates, phases or targets: the chat's date chip follows now, and the KPI
      // table reads the campaign afresh when it shows again, not from its saved copy (browser test 30 Nov)
      clearTrackerCache()
      const c = (await build.refetch()).data?.campaign
      if (c) onDates?.(c.start_date, c.end_date)
    }
  }
  const said = done && done.at === replies ? done.text : null

  const cardError = (id: string) =>
    build.error && (build.errorAt === `apply:${id}` || build.errorAt === `drop:${id}`) ? build.error : null
  // a card refused and gone from the list still says why
  const orphanError =
    build.error && /^(apply|drop):/.test(build.errorAt ?? '') && !cards.some((p) => build.errorAt?.endsWith(`:${p.id}`))
      ? build.error
      : null
  if (!cards.length && !orphanError && !said) return null
  return (
    <div className="mb-6 flex flex-col gap-3">
      <PendingCardList
        pending={cards}
        busy={build.busy}
        cardError={cardError}
        onApply={press('Applied', build.applyChange)}
        onDrop={press('Not now', build.dropChange)}
        campaignName={campaignName}
      />
      {said ? <p className="paragraph-sm text-secondary [overflow-wrap:anywhere]">{said}</p> : null}
      {orphanError ? (
        <p role="alert" className="rounded-lg border border-error bg-error-primary px-3 py-2 paragraph-sm text-error">
          {orphanError}
        </p>
      ) : null}
      <Link to={`/campaign-builder/${campaignId}`} className="paragraph-xs text-tertiary underline">
        Open {campaignName}
      </Link>
    </div>
  )
}
