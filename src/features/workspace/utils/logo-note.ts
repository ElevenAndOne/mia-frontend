/**
 * A logo Mia read herself (their website, Facebook or Instagram picture) that nobody has said is theirs is not put on
 * posts (backend brand_kit_service.logo_is_guess, picture_look.auto_logo). The app said "used on your posts" for it
 * anyway (audit 7 Dec 2026, section 3). Mia asks about it on WhatsApp after a set of posts is booked.
 */
export interface KitLogo {
  cdn_url?: string | null
  source?: string | null
  confirmed?: boolean | null
}

const FOUND_ON: Record<string, string> = {
  website: 'your website',
  facebook: 'your Facebook Page',
  instagram: 'your Instagram',
}

/** "your website" when the logo is one Mia found and nobody confirmed; null when a person chose it. */
export const foundLogoWhere = (logo: KitLogo | null | undefined): string | null => {
  if (!logo || logo.confirmed) return null
  return FOUND_ON[logo.source ?? ''] ?? null
}

export const foundLogoNote = (where: string): string =>
  `Mia found this on ${where}. It won't go on your posts until you say it's yours (Mia asks on WhatsApp), or upload your own.`
