import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { cleanTyped } from './amount'

// One input for every editable value on the campaign page (live test 21 Oct: some boxes saved on Enter, some only
// on leaving, and each read numbers its own way). It saves on Enter or on leaving the box, only when the text changed,
// and sends exactly what was typed: the server reads amounts ("60k", "R124", "5%") with one shared reader and says
// plainly when it can't.
export function Field({
  value,
  onCommit,
  onTyping,
  amount = false,
  ...rest
}: {
  value: string | number | null | undefined
  onCommit: (typed: string) => void
  onTyping?: (typed: string) => void // what is in the box as it's typed, before it saves (a row shows "Set" for it)
  amount?: boolean // a money/number box: on save, drop a stray leading letter (a focus-steal "n53300" -> "53300", #22)
} & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'onBlur' | 'onKeyDown'
>) {
  const shown = value == null ? '' : String(value)
  const [v, setV] = useState(shown)
  // A refresh never overwrites a box the PM is typing in, and typing in a box that disappears (a plan run starting)
  // is saved, not dropped (review 26 Oct). amount rides along so the unmount save cleans the same way (#22).
  const focused = useRef(false)
  const latest = useRef({ v, shown, onCommit, amount })
  latest.current = { v, shown, onCommit, amount }
  useEffect(() => {
    if (!focused.current) setV(shown)
  }, [shown])
  useEffect(
    () => () => {
      const { v: typed, shown: was, onCommit: save, amount: amt } = latest.current
      const out = cleanTyped(typed, amt)
      if (focused.current && out !== was.trim()) save(out)
    },
    [],
  )
  const commit = () => {
    focused.current = false
    const out = cleanTyped(v, amount)
    setV(out) // show the cleaned text, so a stripped stray char doesn't linger when the value didn't change (#22)
    if (out !== shown.trim()) onCommit(out)
  }
  return (
    <input
      {...rest}
      value={v}
      onFocus={() => {
        focused.current = true
      }}
      onChange={(e) => {
        setV(e.target.value)
        onTyping?.(e.target.value)
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur() // saves through onBlur, once
        } else if (e.key === 'Escape') {
          setV(shown)
          onTyping?.(shown)
        }
      }}
    />
  )
}
