import { useEffect, useState } from 'react'

// One calm line under a wait screen (#18). It rotates slowly (~24s a line) through what Mia's doing now, a tip, and a
// client nugget, so a long wait never looks frozen. It takes the doing line and the nuggets ready-made (built in
// wait.ts) so this file imports nothing from parts and stays a pure component (no fast-refresh warning, no cycle).
const ROTATE_MS = 24000
const TIPS = [
  'You can leave this page — it keeps going, and picks up where it left off.',
  'Nothing here needs you yet. Mia flags anything that does.',
  'When it’s ready, you can change any number or line before it goes live.',
  'Mia writes every job’s words herself, so you start from a full draft, not a blank page.',
  'Anything Mia isn’t sure about, she asks you — she doesn’t guess.',
]

export function WaitLine({ doing, nuggets, leadTips = [] }: { doing: string | null; nuggets: string[]; leadTips?: string[] }) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), ROTATE_MS)
    return () => clearInterval(t)
  }, [])
  // rotate doing -> tip -> nugget; doing is recomputed live from the current stage each render
  const tips = [...leadTips, ...TIPS]
  const cat = tick % 3
  const round = Math.floor(tick / 3)
  const line =
    cat === 0 && doing
      ? doing
      : cat === 2 && nuggets.length
        ? nuggets[round % nuggets.length]
        : tips[round % tips.length]
  // key={tick} remounts the line so the fade-up animation (the app's shared mia-fade-in) plays on every change
  return (
    <p key={tick} className="mia-fade-in paragraph-xs text-tertiary [overflow-wrap:anywhere]" aria-live="polite">
      {line}
    </p>
  )
}

// A short payoff when a wait finishes: the check draws itself in for about a second before the page shows what's next.
export function WaitDone({ what }: { what: string }) {
  return (
    <section
      className="flex items-center gap-3 rounded-xl border border-secondary bg-primary p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
      role="status"
    >
      <svg className="wait-check shrink-0" width="30" height="30" viewBox="0 0 52 52" fill="none" aria-hidden="true">
        <circle cx="26" cy="26" r="24" stroke="var(--color-background-brand-solid)" strokeWidth="3" />
        <path d="M15 27 l8 8 l15 -17" stroke="var(--color-background-brand-solid)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <p className="subheading-sm text-primary">
        The {what} is ready
        <span className="block paragraph-xs text-tertiary">Taking you to what needs you…</span>
      </p>
    </section>
  )
}
