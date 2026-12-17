import { describe, expect, it } from 'vitest'
import { answerNoteFor, noteHasMore, type AnswerNote } from './answer-note'

const note = (nid: string, text: string, extra: Partial<AnswerNote> = {}): AnswerNote => ({ nid, text, ...extra })

describe('answerNoteFor', () => {
  const notes = [
    note('a', 'Budget set to R80,000', { full: 'Budget set to R80,000 for the whole flight' }),
    note('b', 'Dropped the emailer', { deliverable: 'Launch emailer' }),
  ]

  it('matches a chat line to its note by the shared text (both the live and reloaded path)', () => {
    expect(answerNoteFor('Dropped the emailer', notes)?.nid).toBe('b')
    expect(answerNoteFor('Budget set to R80,000', notes)?.full).toBe('Budget set to R80,000 for the whole flight')
  })

  it('returns undefined for an ordinary Mia reply or a note no longer in the list', () => {
    expect(answerNoteFor("Here's what I'd suggest…", notes)).toBeUndefined()
    expect(answerNoteFor('', [])).toBeUndefined()
  })

  it('last match wins when two notes share the same text', () => {
    const dup = [note('x', 'Same line'), note('y', 'Same line', { deliverable: 'Job Y' })]
    expect(answerNoteFor('Same line', dup)?.nid).toBe('y')
  })
})

describe('noteHasMore', () => {
  it('offers Show more only when the full change says more than the line', () => {
    expect(noteHasMore('short', 'short and then some more')).toBe(true)
    expect(noteHasMore('same', 'same')).toBe(false)
    expect(noteHasMore('same', '  same  ')).toBe(false) // whitespace-only difference is not more
    expect(noteHasMore('line', undefined)).toBe(false)
    expect(noteHasMore('line', '')).toBe(false)
  })
})
