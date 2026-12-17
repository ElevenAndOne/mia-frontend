// An amount box saves exactly what was typed (the server reads "60k", "R124", "5%" with one shared reader); we only
// strip a leading run that can't begin an amount, so a key meant elsewhere that lands first (a stray "n", a space)
// doesn't make the save fail ("n53300" -> "53300"). #22. A plain text box is left untouched beyond the usual trim.
export function cleanTyped(typed: string, amount: boolean): string {
  return (amount ? typed.replace(/^[^\d.$€£R%+-]+/i, '') : typed).trim()
}
