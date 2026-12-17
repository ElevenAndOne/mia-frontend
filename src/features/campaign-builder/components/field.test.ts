import { describe, expect, it } from 'vitest'
import { cleanTyped } from './amount'

// #22: an amount box drops a leading run that can't begin an amount (a key meant elsewhere lands first), but keeps
// everything the server's amount reader understands. A plain text box is only trimmed.
describe('cleanTyped', () => {
  it('drops a stray leading letter on an amount box', () => {
    expect(cleanTyped('n53300', true)).toBe('53300')
    expect(cleanTyped('x60k', true)).toBe('60k')
  })

  it('keeps what an amount can legitimately start with', () => {
    expect(cleanTyped('53300', true)).toBe('53300')
    expect(cleanTyped('R124', true)).toBe('R124') // a typed currency sign
    expect(cleanTyped('5%', true)).toBe('5%')
    expect(cleanTyped('.5', true)).toBe('.5')
    expect(cleanTyped('60k', true)).toBe('60k') // the k suffix is not leading, untouched
  })

  it('trims whitespace on both kinds and leaves text boxes otherwise alone', () => {
    expect(cleanTyped('  53300  ', true)).toBe('53300')
    expect(cleanTyped('  n53300', true)).toBe('53300')
    expect(cleanTyped('n53300', false)).toBe('n53300') // a name/format box is never stripped
    expect(cleanTyped('  Festive launch  ', false)).toBe('Festive launch')
  })

  it('an amount box of pure junk clears to empty', () => {
    expect(cleanTyped('abc', true)).toBe('')
    expect(cleanTyped('', true)).toBe('')
  })
})
