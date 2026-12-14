import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { QRCodeSVG } from 'qrcode.react'
import { Spinner } from '../../../components/spinner'
import { useSession } from '../../../contexts/session-context'
import { fetchHomeBrief } from '../../home/services/home-brief-api'
import { homeBriefKey } from '../../home/hooks/use-home-brief'
import {
  completeBasicOnboarding,
  fetchReadiness,
  linkFoundPage,
  startReading,
  type FoundPage,
  type Readiness,
} from '../services/basic-onboarding-service'
import {
  confirmWhatsAppVerification,
  fetchWhatsAppNumber,
  sendWelcomeNow,
  startWhatsAppVerification,
} from '../../workspace/services/whatsapp-number-service'
import { openWhatsAppChat } from '../../../utils/whatsapp-share'
import { StorageKey } from '../../../constants/storage-keys'

/**
 * Onboarding for a Basic workspace (docs2/BASIC_ONBOARDING.md).
 *
 * A separate view from the scripted chat, on purpose. That flow connects ad accounts and
 * explains a spend insight — the wrong conversation entirely with the owner of a golf club
 * who has a Page and no budget. This is five steps with one decision each, which is a
 * different shape from a conversation and would only fight the chat machinery.
 *
 * **Phone-first.** Eight files in the whole frontend mention a breakpoint and onboarding had
 * none, so this is where the habit gets set: one column, full-width controls, nothing that
 * needs two hands. The desktop version is the same thing with more margin.
 *
 * What it is actually for: filling the grounding the WhatsApp photo flow depends on — their
 * posts, how they sound, what's on this week. Skip that and the first photo comes back
 * generic, which is the one promise the tier makes.
 */

type StepId = 'pages' | 'details' | 'reading' | 'hi' | 'done'

const CARD = 'rounded-xl border border-primary bg-secondary p-4 flex flex-col gap-3'
const FIELD =
  'w-full rounded-lg border border-primary bg-primary px-3 py-2.5 paragraph-sm text-primary placeholder:text-quaternary'
const PRIMARY =
  'w-full rounded-lg bg-brand-solid px-4 py-3 paragraph-sm font-semibold text-white disabled:opacity-50'
const QUIET = 'w-full rounded-lg px-4 py-2.5 paragraph-sm text-tertiary'

// The read is three Meta calls and a model call, so about a minute is honest. These are the
// two points after it where waiting stops being useful: say something at the first, stop
// waiting at the second. Nobody should ever be able to sit on this screen indefinitely —
// that is exactly what happened when completion depended on an optional step.
const SAY_ITS_SLOW_MS = 45_000
const STOP_WAITING_MS = 120_000

// Reading the verification code means leaving for WhatsApp, and a phone will discard the
// browser tab while you are gone. Everything here lived in component state, so coming back
// meant starting at "That's them" and typing the number again — which is the point in the
// flow people are least willing to repeat.
//
// Only the step and the typed website are kept here. Whether the Page is linked and whether
// the number is verified are asked of the server on mount, because those are facts about the
// workspace, not about this tab — and a resumed tab must not claim a number is confirmed
// because it once was in some earlier session.
const RESUME_WINDOW_MS = 6 * 60 * 60 * 1000

type Resume = { tenantId: string | null; step: StepId; website: string; ts: number }

const readResume = (tenantId: string | null | undefined): Resume | null => {
  try {
    const raw = localStorage.getItem(StorageKey.BASIC_ONBOARDING_PROGRESS)
    if (!raw) return null
    const saved = JSON.parse(raw) as Resume
    if (!saved?.step || Date.now() - (saved.ts || 0) > RESUME_WINDOW_MS) return null
    // Only this workspace's place. The store is per browser, not per workspace, so an
    // abandoned run earlier in the day would otherwise start the NEXT sign-up on the same
    // machine at step three — skipping "We found your pages" for a different business.
    if (saved.tenantId && tenantId && saved.tenantId !== tenantId) return null
    return saved
  } catch {
    return null
  }
}

const writeResume = (value: Omit<Resume, 'ts'>) => {
  try {
    localStorage.setItem(
      StorageKey.BASIC_ONBOARDING_PROGRESS,
      JSON.stringify({ ...value, ts: Date.now() })
    )
  } catch {
    // Private windows and blocked site data. Losing the place is the old behaviour, not a
    // reason to break onboarding.
  }
}

const clearResume = () => {
  try {
    localStorage.removeItem(StorageKey.BASIC_ONBOARDING_PROGRESS)
  } catch {
    /* see above */
  }
}

interface Props {
  onComplete: () => void
  onConnectPlatform: (platformId: string) => void
}

export const BasicOnboarding = ({ onComplete, onConnectPlatform }: Props) => {
  const { sessionId, activeWorkspace } = useSession()
  const [readiness, setReadiness] = useState<Readiness | null>(null)
  const resumed = useRef(readResume(activeWorkspace?.tenant_id))
  const [step, setStep] = useState<StepId>(() => resumed.current?.step ?? 'pages')
  const [website, setWebsite] = useState(() => resumed.current?.website ?? '')
  const [whatsapp, setWhatsapp] = useState('')
  const [loading, setLoading] = useState(true)
  // The first readiness read failed (a blip, a 500): not the same as "no Page". It showed *Connect your Page* and sent
  // an owner whose Page was already linked back through Facebook (audit 7 Dec 2026, section 3).
  const [loadFailed, setLoadFailed] = useState(false)
  const hadReadiness = useRef(false)
  const [starting, setStarting] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [linkFailed, setLinkFailed] = useState(false)
  const [readingSince, setReadingSince] = useState<number | null>(null)
  const [waited, setWaited] = useState(0)
  // The number is a claim until a code comes back. Until this slice it was typed, held in
  // state and then dropped on Continue — the screen promised a code that was never sent.
  const [code, setCode] = useState('')
  const [codeSent, setCodeSent] = useState(false)
  const [waError, setWaError] = useState<string | null>(null)
  // Set when the code was stored but WhatsApp did not deliver it (a wrong number, or the
  // template failed): the screen must not claim "we sent a code" (30 Sep 2026).
  const [notDelivered, setNotDelivered] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [finishSlow, setFinishSlow] = useState(false)
  const queryClient = useQueryClient()
  const [checking, setChecking] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  // The Say hi step (P2): WhatsApp with "Hi Mia!" typed in, and whether they tapped it.
  const [sayHiUrl, setSayHiUrl] = useState<string | null>(null)
  const [sayHiAppUrl, setSayHiAppUrl] = useState<string | null>(null)
  const [saidHi, setSaidHi] = useState(false)
  const [numberChecked, setNumberChecked] = useState(false)
  // Several Pages found at sign-up: which one they tapped. Nothing is attached until they
  // confirm, same as the one-Page case.
  const [picked, setPicked] = useState<string | null>(null)
  // Set while the browser is on its way to Facebook. Two taps used to mint two consent URLs
  // three seconds apart, and the second return landed with nothing waiting for it.
  const [leaving, setLeaving] = useState(false)
  const toFacebook = () => {
    if (leaving) return
    setLeaving(true)
    onConnectPlatform('meta')
    // Desktop opens a popup and comes back here; let them try again if they closed it.
    window.setTimeout(() => setLeaving(false), 10_000)
  }
  const attach = async (found: { id: string; name: string }, ig: Readiness['instagram']) => {
    setConfirming(true)
    setLinkFailed(false)
    const ok = await linkFoundPage(sessionId || '', found, ig)
    // A failed link used to move on as if it had worked, and the drafts later had no Page
    // to read or post to. Say so and let them retry.
    if (!ok) {
      setConfirming(false)
      setLinkFailed(true)
      return
    }
    // "Connecting…" stays up until the next step shows. It used to drop as soon as the link
    // returned, and the readiness refresh after it (5 s in testing, 16 Oct 2026) left
    // "That's them" sitting there looking like the tap did nothing.
    await refresh()
    setStep('details')
    setConfirming(false)
  }

  const refresh = useCallback(async () => {
    if (!sessionId) return
    let r = await fetchReadiness(sessionId)
    // Before anything has been read, a failure is tried twice more; the 5-second poll while reading just waits for
    // its next turn. A failed read never replaces what was already known.
    for (let attempt = 1; !r && !hadReadiness.current && attempt < 3; attempt++) {
      await new Promise((res) => setTimeout(res, 800 * attempt))
      r = await fetchReadiness(sessionId)
    }
    if (r) {
      hadReadiness.current = true
      setReadiness(r)
      setLoadFailed(false)
    } else if (!hadReadiness.current) {
      setLoadFailed(true)
    }
    setLoading(false)
  }, [sessionId])

  const tryAgain = () => {
    setLoadFailed(false)
    setLoading(true)
    void refresh()
  }

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Send (or resend) the code and stay on this screen.
  const sendCode = async () => {
    if (!sessionId || !whatsapp.trim()) return
    setStarting(true)
    setWaError(null)
    try {
      const res = await startWhatsAppVerification(sessionId, whatsapp.trim())
      setCode('')
      setCodeSent(true)
      if (res?.verified) {
        // Already confirmed on their other business (D17): nothing to type.
        setConfirmed(true)
      } else {
        setNotDelivered(res?.delivered === false)
      }
    } catch (e) {
      // Stay here and say so. Moving on after a failed send left the screen
      // promising a code that was never sent (29 Sep 2026: the backend was down
      // and the person landed on the next page with no way back). Tapping again
      // resends; there is no skip, because without a number Mia cannot reach them.
      const reason = e instanceof Error ? e.message : ''
      setWaError(
        /fetch|network/i.test(reason)
          ? "Couldn't reach Mia to send the code. Check your connection and tap again."
          : reason || 'Could not send the code. Tap to try again.',
      )
    }
    setStarting(false)
  }

  // Remember where they are, so a tab the phone discarded while they read the code in
  // WhatsApp comes back to the same screen.
  useEffect(() => {
    if (step === 'done') return
    writeResume({ tenantId: activeWorkspace?.tenant_id ?? null, step, website })
  }, [step, website, activeWorkspace?.tenant_id])

  // What is actually true about the number — asked of the server, not remembered from a
  // previous tab. A resumed session must never *claim* a number is confirmed; if it is,
  // the workspace says so.
  useEffect(() => {
    if (!sessionId) return
    let live = true
    fetchWhatsAppNumber(sessionId)
      .then((state) => {
        if (live) setNumberChecked(true)
        if (!live || !state || state.unavailable) return
        setSayHiUrl(state.say_hi_url || state.start_chat_url || null)
        setSayHiAppUrl(state.say_hi_app_url || null)
        if (state.whatsapp_number) setWhatsapp((w) => w || state.whatsapp_number || '')
        if (state.verified) {
          setCodeSent(true)
          setConfirmed(true)
        } else if (state.awaiting_code) {
          setCodeSent(true)
        }
      })
      .catch(() => {
        // Nothing to restore. The screen still works from scratch.
        if (live) setNumberChecked(true)
      })
    return () => {
      live = false
    }
  }, [sessionId])

  // Leave the questions behind and start the read. Called from every exit out of this step —
  // confirmed, skipped, or the code could not be sent — so there is one place that decides
  // what "moving on" means.
  const proceed = useCallback(async () => {
    if (!sessionId) return
    setStarting(true)
    // Move on regardless of what the call returns. The read is the product being made, but
    // a client who cannot start it should still reach their home page rather than being
    // held on a button that will not budge.
    await startReading(sessionId, website)
    setStarting(false)
    setStep('reading')
  }, [sessionId, website])

  // The reading step polls, because it is doing real work — the organic read, the brand
  // guide and the website. A spinner that finishes on a timer would be a lie about whether
  // the posts Mia is about to write have anything behind them.
  useEffect(() => {
    if (step !== 'reading') {
      setReadingSince(null)
      setWaited(0)
      return
    }
    const started = Date.now()
    setReadingSince(started)
    const t = setInterval(() => {
      setWaited(Date.now() - started)
      void refresh()
    }, 5000)
    return () => clearInterval(t)
  }, [step, refresh])

  // What "finished" means. The voice is the last thing the read does, so it is the signal —
  // and the website only counts if they actually gave one, because a skipped question has
  // nothing to wait for. Completion used to require every step, which made this screen
  // unreachable for anyone who left the website blank.
  // Never show "Connect your Page" to somebody whose Page is already attached — a resumed
  // tab would otherwise walk them back through a step the workspace has finished.
  useEffect(() => {
    if (step === 'pages' && readiness?.page?.linked && resumed.current) setStep('details')
  }, [step, readiness])

  const stepDone = (key: string) => !!readiness?.steps?.find((s) => s.key === key)?.done
  const askedForWebsite = website.trim().length > 0
  // The server says when the read is over ("read"), whatever it managed to learn. Waiting only on
  // "brand" left a Page with almost no posts and no website spinning for the full two minutes
  // (Blue Square sign-up, 17 Oct 2026). Older servers don't send "read": the old rule still applies.
  const readFinished =
    stepDone('read') || (stepDone('brand') && (!askedForWebsite || stepDone('website')))
  const slow = readingSince !== null && waited > SAY_ITS_SLOW_MS

  useEffect(() => {
    if (step !== 'reading') return
    // A resumed tab whose read already finished goes straight through: no rows to watch.
    // The read is over: one last step, saying hi on WhatsApp (P2). With no link to offer
    // (WhatsApp not on for this workspace) they go straight in, as before.
    if ((readFinished || waited > STOP_WAITING_MS) && numberChecked) setStep(sayHiUrl ? 'hi' : 'done')
  }, [step, readFinished, waited, sayHiUrl, numberChecked])

  // The end takes them in by itself (Josh, 29 Sep 2026). Two people reach this screen: one
  // watching the read finish, one coming back from WhatsApp. Neither should have to find a
  // button. The server has already marked the workspace done when the read finished
  // (routes/onboarding._read_pages_safely); this call is the same write, idempotent, and
  // then the home brief is fetched BEFORE the shell renders so the home page arrives with
  // the week already on it instead of "reading your pages" for three seconds.
  const finished = useRef(false)
  const finish = useCallback(async () => {
    if (finished.current) return
    finished.current = true
    setFinishing(true)
    const slow = window.setTimeout(() => setFinishSlow(true), 8000)
    try {
      if (sessionId) await completeBasicOnboarding(sessionId)
      const tenantId = activeWorkspace?.tenant_id
      if (sessionId && tenantId) {
        await Promise.race([
          queryClient.prefetchQuery({
            queryKey: homeBriefKey(tenantId),
            queryFn: () => fetchHomeBrief(sessionId, tenantId),
          }),
          new Promise((r) => window.setTimeout(r, 6000)),
        ])
      }
    } catch {
      /* the app opens either way */
    }
    window.clearTimeout(slow)
    clearResume()
    onComplete()
  }, [sessionId, activeWorkspace?.tenant_id, queryClient, onComplete])

  // A resumed tab on the Say hi step with no link to offer (WhatsApp off here) goes in.
  useEffect(() => {
    if (step === 'hi' && numberChecked && !sayHiUrl) setStep('done')
  }, [step, numberChecked, sayHiUrl])

  useEffect(() => {
    if (step === 'done' && !loading) void finish()
  }, [step, loading, finish])

  // Nothing read yet and the read failed: no step is shown, only the retry (below).
  const ready = !loading && !loadFailed

  const page = readiness?.page
  const instagram = readiness?.instagram
  const choices: FoundPage[] = !page ? readiness?.pages ?? [] : []

  return (
    <div className="min-h-full bg-primary px-4 py-8 flex justify-center">
      <div className="w-full max-w-[26rem] flex flex-col gap-6">
        {step !== 'done' && (
        <header className="flex flex-col gap-1">
          <p className="paragraph-xs text-quaternary uppercase tracking-widest">
            Setting up {page?.name ?? 'your workspace'}
          </p>
          <h1 className="heading-sm text-primary">
            {/* Only say we found them when we did. The heading used to claim a find over a
                screen asking them to connect, which reads as the app being broken. */}
            {/* Nothing known yet (still loading, or the load failed): no claim either way. */}
            {step === 'pages' &&
              (!ready
                ? 'Your pages'
                : page
                  ? 'We found your pages'
                  : choices.length
                    ? 'Which Page is this for?'
                    : 'Connect your Page')}
            {step === 'details' && 'Two quick things'}
            {step === 'reading' && 'Reading your pages…'}
            {step === 'hi' && 'Say hi to Mia'}
          </h1>
        </header>
        )}

        {loading && (
          <div className="flex items-center gap-3 py-6" role="status">
            <Spinner size="md" />
            <p className="paragraph-sm text-secondary">Getting your pages…</p>
          </div>
        )}

        {!loading && loadFailed && (
          <div className={CARD}>
            <p className="paragraph-sm text-primary" role="alert">
              Couldn't reach Mia to check your pages. Check your connection and try again.
            </p>
            <button type="button" className={PRIMARY} onClick={tryAgain}>
              Try again
            </button>
          </div>
        )}

        {/* ---- pages: pre-selected, one tap confirms -------------------- */}
        {ready && step === 'pages' && (
          <div className={CARD}>
            {page ? (
              <>
                <Row label={`${page.name} · Facebook`} ok />
                {instagram?.publishable ? (
                  <Row label={`${instagram.username} · Instagram`} ok />
                ) : (
                  <div className="flex flex-col gap-1.5 rounded-lg border border-primary p-3">
                    <p className="paragraph-sm text-primary">No Instagram connected</p>
                    {/* Said here rather than at publish time. No permission can post to a
                        personal account, and finding that out at the moment someone approves
                        a post is the worst possible time. */}
                    <p className="paragraph-xs text-tertiary">
                      Mia can post to Facebook either way. To add Instagram, it needs to be a
                      Business or Creator account linked to this Page — it's free and takes two
                      minutes in the Instagram app.
                    </p>
                  </div>
                )}
                {/* Confirming is what attaches it. A Page found at sign-up is held against
                    the person, not the workspace, until they say yes to it here. */}
                <button
                  type="button"
                  className={PRIMARY}
                  disabled={confirming}
                  onClick={async () => {
                    if (page.linked) {
                      setStep('details')
                      return
                    }
                    await attach(page, instagram ?? null)
                  }}
                >
                  {confirming ? 'Connecting…' : linkFailed ? 'Try again' : "That's them"}
                </button>
                {linkFailed && (
                  <p className="paragraph-xs text-error-primary" role="alert">
                    That didn't connect. Try again, or reconnect with Facebook below.
                  </p>
                )}
                {/* Always offered, not only after a failed link: with one Page found, "That's
                    them" was the only way on, so a wrong Page (or an Instagram left unticked in
                    Facebook's dialog) was linked or left them stuck (audit, 24 Nov 2026). */}
                <button type="button" className={QUIET} disabled={leaving || confirming} onClick={toFacebook}>
                  {leaving
                    ? 'Opening Facebook…'
                    : linkFailed
                      ? 'Reconnect with Facebook'
                      : instagram?.publishable
                        ? 'Not this Page? Reconnect with Facebook'
                        : 'Wrong Page, or Instagram missing? Reconnect with Facebook'}
                </button>
              </>
            ) : choices.length ? (
              <>
                {/* Several Pages came back from Facebook. Sending them to Facebook again
                    here (what this screen used to do) grants the same Pages and lands back
                    on the same screen — a real sign-up went round that loop on 15 Oct 2026. */}
                <p className="paragraph-sm text-tertiary">
                  You manage {choices.length} Pages. Pick the one Mia should post to. You can
                  change it later in Settings.
                </p>
                <div role="radiogroup" aria-label="Your Facebook Pages" className="flex flex-col gap-2">
                  {choices.map((c) => {
                    const on = picked === c.id
                    return (
                      <button
                        key={c.id}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => setPicked(c.id)}
                        className={`flex items-start gap-3 rounded-lg border p-3 text-left ${
                          on ? 'border-brand-solid bg-brand-primary' : 'border-primary'
                        }`}
                      >
                        <span
                          aria-hidden
                          className={`mt-0.5 h-4 w-4 shrink-0 rounded-full border ${
                            on ? 'border-transparent bg-brand-solid' : 'border-primary'
                          }`}
                        />
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="paragraph-sm text-primary break-words">{c.name}</span>
                          <span className="paragraph-xs text-tertiary break-words">
                            {c.instagram.publishable && c.instagram.username
                              ? `Instagram: ${c.instagram.username}`
                              : 'Facebook only (no Business Instagram linked)'}
                          </span>
                        </span>
                      </button>
                    )
                  })}
                </div>
                <button
                  type="button"
                  className={PRIMARY}
                  disabled={!picked || confirming}
                  onClick={async () => {
                    const c = choices.find((x) => x.id === picked)
                    if (c) await attach(c, c.instagram)
                  }}
                >
                  {confirming ? 'Connecting…' : linkFailed ? 'Try again' : 'Use this Page'}
                </button>
                {linkFailed && (
                  <p className="paragraph-xs text-error-primary" role="alert">
                    That didn't connect. Try again, or reconnect with Facebook below.
                  </p>
                )}
                {/* Facebook asks which Pages to share; one left unticked there is missing
                    here, and going back is the only way to add it. */}
                <button type="button" className={QUIET} disabled={leaving} onClick={toFacebook}>
                  {leaving ? 'Opening Facebook…' : 'Not listed? Reconnect with Facebook'}
                </button>
              </>
            ) : (
              <>
                <p className="paragraph-sm text-tertiary">
                  Connect the Facebook Page you post from. Mia reads what you've already posted
                  so your first drafts sound like you, not like anyone.
                </p>
                {/* Instagram comes through the Page, and this is the only screen that says
                    so. Someone who signed up to post to Instagram needs to see it named
                    here, not discover at the end that we only ever asked about Facebook. */}
                <p className="paragraph-xs text-tertiary">
                  Instagram comes with it, if yours is a Business or Creator account linked to
                  the Page.
                </p>
                {/* Signing in asked for their name and nothing else, which is why Facebook
                    asks a second time here. Said plainly, because an unexplained second
                    consent screen looks like the first one failed. */}
                <p className="paragraph-xs text-quaternary">
                  Facebook asks separately for permission to read a Page — signing in only
                  told us who you are.
                </p>
                <button type="button" className={PRIMARY} disabled={leaving} onClick={toFacebook}>
                  {leaving ? 'Opening Facebook…' : 'Continue with Facebook'}
                </button>
              </>
            )}
          </div>
        )}

        {/* ---- the two questions --------------------------------------- */}
        {ready && step === 'details' && (
          <div className="flex flex-col gap-4">
            <div className={CARD}>
              <label htmlFor="ob-website" className="paragraph-sm font-semibold text-primary">
                Your website
              </label>
              <input
                id="ob-website"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder="yourbusiness.co.za"
                inputMode="url"
                className={FIELD}
              />
              <p className="paragraph-xs text-tertiary">
                Optional — but it's where your colours, your fonts and what's on this week come
                from. It's the difference between a post that sounds like you and one that
                sounds like anyone.
              </p>
            </div>

            <div className={CARD}>
              <label htmlFor="ob-whatsapp" className="paragraph-sm font-semibold text-primary">
                Your WhatsApp number
              </label>
              <input
                id="ob-whatsapp"
                value={whatsapp}
                onChange={(e) => {
                  setWhatsapp(e.target.value)
                  // A different number needs its own code: the one already sent went to the old one.
                  if (codeSent && !confirmed) {
                    setCodeSent(false)
                    setCode('')
                    setNotDelivered(false)
                    setWaError(null)
                  }
                }}
                placeholder="082 123 4567"
                inputMode="tel"
                className={FIELD}
              />
              {/* Required, because for a Basic workspace this IS the product. Finishing
                  without it leaves someone holding an app they were never meant to live in. */}
              <p className="paragraph-xs text-tertiary">
                This is how Mia works: send a photo, get two finished posts back. We'll text you
                a code to check it's your phone.
              </p>
              {codeSent ? (
                <>
                  <p className="paragraph-xs text-tertiary">
                    {notDelivered
                      ? `WhatsApp couldn't deliver the code to ${whatsapp.trim()} yet. Check the number, or send a new code.`
                      : `We sent a six-digit code to ${whatsapp.trim()} on WhatsApp.`}
                  </p>
                  <input
                    id="ob-wa-code"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="6-digit code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    className={FIELD}
                  />
                  {confirmed ? (
                    <p className="paragraph-xs text-tertiary">Confirmed — Mia can reach you.</p>
                  ) : (
                    // Never a dead end: a typo in the number, or a code that never arrived,
                    // used to leave this screen with no way forward (a reload resumed it).
                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        className="paragraph-xs text-quaternary hover:text-secondary"
                        disabled={starting || checking}
                        onClick={() => void sendCode()}
                      >
                        Send a new code
                      </button>
                      <button
                        type="button"
                        className="paragraph-xs text-quaternary hover:text-secondary"
                        disabled={starting || checking}
                        onClick={() => {
                          setCodeSent(false)
                          setCode('')
                          setNotDelivered(false)
                          setWaError(null)
                        }}
                      >
                        Use a different number
                      </button>
                    </div>
                  )}
                </>
              ) : null}
              {waError && <p className="paragraph-xs text-quaternary">{waError}</p>}
            </div>

            {/* One button, and it always does the thing the screen is waiting for.
                Splitting it — a purple Continue beside a muted "Confirm this number" —
                meant the prominent action skipped verification, so the code went out, was
                never confirmed, and Mia stayed silent. The obvious press must be the right
                one; skipping is a deliberate choice underneath. */}
            <button
              type="button"
              className={PRIMARY}
              disabled={!whatsapp.trim() || starting || checking}
              onClick={async () => {
                if (!sessionId) return

                // Nothing sent yet: send the code and stay on this screen.
                if (!codeSent) {
                  await sendCode()
                  return
                }

                // A code is typed and not yet confirmed: confirm it, then carry on.
                if (!confirmed && code.trim().length >= 4) {
                  setWaError(null)
                  setChecking(true)
                  try {
                    await confirmWhatsAppVerification(sessionId, code.trim())
                    setConfirmed(true)
                    setChecking(false)
                    await proceed()
                  } catch (e) {
                    setWaError(e instanceof Error ? e.message : 'That code did not work')
                    setChecking(false)
                  }
                  return
                }

                // WhatsApp is the product on Basic (29 Sep 2026): there is no way past this
                // screen without a confirmed number. Only a confirmed code reaches proceed().
                if (confirmed) await proceed()
              }}
            >
              {checking || starting ? (
                <span className="inline-flex items-center justify-center gap-2">
                  <Spinner size="sm" variant="light" />
                  {checking ? 'Checking…' : 'Sending…'}
                </span>
              ) : !codeSent
                    ? waError
                      ? 'Send me the code again'
                      : 'Send me the code'
                    : !confirmed && code.trim().length >= 4
                      ? 'Confirm and carry on'
                      : confirmed
                        ? 'Continue'
                        : 'Type the code to continue'}
            </button>
            {!whatsapp.trim() && (
              <p className="paragraph-xs text-quaternary text-center">
                A number is needed to finish — it's where Mia does the work.
              </p>
            )}
          </div>
        )}

        {/* ---- reading: real progress, never a spinner ----------------- */}
        {ready && step === 'reading' && (
          <div className={CARD} role="status">
            {(readiness?.steps ?? [])
              // No website given: there is nothing to read, so no row waits for it, and the
              // voice comes from the Page alone (9 Oct 2026: a spinner sat on "Read your
              // website" for a workspace that never had one).
              .filter((s) => s.key !== 'website' || askedForWebsite)
              // "read" is the server saying the read is over: a signal, not a row to show.
              .filter((s) => s.key !== 'read')
              .map((s) => (
                <Row
                  key={s.key}
                  label={s.label}
                  detail={s.key === 'brand' && !askedForWebsite ? 'From your Page.' : s.detail}
                  ok={s.done}
                  pending={!s.done}
                />
              ))}
            <p className="paragraph-xs text-tertiary">
              About a minute. You can close this and come back: whatever is ticked is saved,
              and the rest finishes on its own.
            </p>
            {/* Say hi while the read runs (review, 18 Oct): the most eager moment shouldn't be a
                spinner. Mia answers "I'm still reading" and comes back with the first posts. */}
            {sayHiUrl && (
              <div className="flex flex-col gap-2 pt-2 border-t border-primary">
                <p className="paragraph-sm text-secondary">Say hi while I read your Page.</p>
                <a
                  className={`${PRIMARY} text-center`}
                  href={sayHiUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => {
                    setSaidHi(true)
                    if (openWhatsAppChat(sayHiAppUrl, sayHiUrl)) e.preventDefault()
                  }}
                >
                  {saidHi ? 'Opened WhatsApp' : 'Say hi to Mia on WhatsApp'}
                </a>
                <div className="hidden sm:flex flex-col items-center gap-2 pt-1">
                  <div className="rounded-lg bg-white p-3">
                    <QRCodeSVG value={sayHiUrl} size={132} />
                  </div>
                  <p className="paragraph-xs text-tertiary">
                On a computer? Scan this with your phone
                {waNumber(sayHiUrl) ? `, or send "Hi Mia" to ${waNumber(sayHiUrl)} on WhatsApp` : ''}.
              </p>
                </div>
              </div>
            )}
            {/* Never a dead end. If the read is slow or has failed, the workspace still
                works — the drafting reads their post history directly either way — so
                holding them here helps nobody. */}
            {slow && (
              <>
                <p className="paragraph-xs text-quaternary">
                  This is taking longer than usual. Everything below that's already ticked is
                  saved, and the rest will finish on its own.
                </p>
                <button type="button" className={QUIET} onClick={() => setStep(sayHiUrl ? 'hi' : 'done')}>
                  Carry on without waiting
                </button>
              </>
            )}
          </div>
        )}

        {/* ---- hi: the first chat starts on WhatsApp (P2, BASIC_FLOWS_FINAL_PLAN 18 Oct) ----
            The welcome is held for new sign-ups, so this button is how the chat begins: it
            opens WhatsApp with "Hi Mia!" typed for them. On a computer, wa.me opens WhatsApp
            Web, which many people don't have, so the QR code sits beside it. */}
        {ready && step === 'hi' && sayHiUrl && (
          <div className={CARD}>
            <p className="paragraph-sm text-secondary">
              I've read your Page. Say hi on WhatsApp and I'll make your first three posts there.
            </p>
            <a
              className={`${PRIMARY} text-center`}
              href={sayHiUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => {
                setSaidHi(true)
                if (openWhatsAppChat(sayHiAppUrl, sayHiUrl)) e.preventDefault()
              }}
            >
              {saidHi ? 'Opened WhatsApp' : 'Say hi to Mia on WhatsApp'}
            </a>
            <div className="hidden sm:flex flex-col items-center gap-2 pt-2">
              <div className="rounded-lg bg-white p-3">
                <QRCodeSVG value={sayHiUrl} size={152} />
              </div>
              <p className="paragraph-xs text-tertiary">On a computer? Scan this with your phone.</p>
            </div>
            {!saidHi && (
              <p className="paragraph-xs text-tertiary">
                Not now? I'll message you on WhatsApp so it's there when you're ready.
              </p>
            )}
            <button
              type="button"
              className={QUIET}
              onClick={() => {
                // Skipping sends Mia's welcome now, so the thread isn't silent (phone test, 18 Oct).
                if (!saidHi && sessionId) void sendWelcomeNow(sessionId)
                setStep('done')
              }}
            >
              {saidHi ? "I've said hi, take me to Mia" : "I'll do it later"}
            </button>
          </div>
        )}

        {/* ---- done: a handover, not a screen (Josh, 29 Sep 2026) ---------- */}
        {ready && step === 'done' && (
          <div className="flex flex-col items-center justify-center gap-4 py-10" role="status">
            <Spinner size="lg" />
            <p className="paragraph-sm text-secondary">{finishing ? 'Taking you in…' : 'All done…'}</p>
            {finishSlow && (
              <button
                type="button"
                className={PRIMARY}
                onClick={() => {
                  clearResume()
                  onComplete()
                }}
              >
                Go in now
              </button>
            )}
          </div>
        )}

        {step === 'details' && (
          <button type="button" className={QUIET} onClick={() => setStep('pages')}>
            Back
          </button>
        )}
      </div>
    </div>
  )
}

const Row = ({
  label,
  detail,
  ok,
  pending,
}: {
  label: string
  detail?: string
  ok?: boolean
  pending?: boolean
}) => (
  <div className="flex items-start gap-3 rounded-lg border border-primary p-3">
    {/* Each step carries its own spinner while it runs and turns solid purple, with a tick,
        when it is done (Josh, 29 Sep 2026) — instead of one spinner at the top. */}
    {pending && !ok ? (
      <Spinner size="sm" className="mt-0.5 shrink-0" />
    ) : (
      <span
        aria-hidden
        className={`mt-0.5 h-4 w-4 shrink-0 rounded-full border flex items-center justify-center ${
          ok ? 'border-transparent bg-brand-solid text-white' : 'border-primary'
        }`}
      >
        {ok && (
          <svg viewBox="0 0 16 16" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M3 8.5l3 3 7-7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </span>
    )}
    <span className="flex flex-col gap-0.5 min-w-0">
      <span className="paragraph-sm text-primary">{label}</span>
      {detail && <span className="paragraph-xs text-tertiary">{detail}</span>}
    </span>
  </div>
)

export default BasicOnboarding

/** Mia's number from a wa.me link, readable: "+27 60 086 5467". Empty when the link has none. */
function waNumber(url: string): string {
  const d = /wa\.me\/(\d{8,15})/.exec(url)?.[1]
  if (!d) return ''
  return d.startsWith('27') && d.length === 11
    ? `+27 ${d.slice(2, 4)} ${d.slice(4, 7)} ${d.slice(7)}`
    : `+${d}`
}
