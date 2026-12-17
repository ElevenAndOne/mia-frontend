// A line in the campaign chat about a change the PM applied ("Applied. …"). The backend sends these two ways: live, in
// the answer_notes list, and after a reload, as a plain assistant message in the chat history. Both carry the same
// `text`, so one text join upgrades either to the rich renderer (deliverable chip + "Show more"). #19
export type AnswerNote = { nid: string; text: string; full?: string; deliverable?: string }

// The note a chat line belongs to, matched on the shared `text`. The last match wins if two notes share text (they then
// render the same). Returns undefined for an ordinary Mia reply, or a note too old to still be in the list.
export function answerNoteFor(content: string, notes: AnswerNote[]): AnswerNote | undefined {
  let found: AnswerNote | undefined
  for (const n of notes) if (n.text === content) found = n
  return found
}

// "Show more" is offered only when the full change says more than the collapsed line.
export function noteHasMore(text: string, full?: string): boolean {
  return !!full && full.trim() !== text.trim()
}
