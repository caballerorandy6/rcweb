// The one place that decides how a phone number is written. Everything that
// stores, looks up or texts a number goes through it: Twilio always sends
// E.164, so a number saved any other way would miss its own STOP.

/** What people type between digits: spaces, dashes, dots, slashes, parentheses and invisible marks */
const SEPARATORS = /[\s\p{Cf}\p{Pd}().\/]/gu;
/** Area code and exchange never start with 0 or 1 in the US and Canada */
const NANP = /^[2-9]\d{2}[2-9]\d{6}$/;

/**
 * A phone number in E.164 ("+13463757534"), or null when it is not one. 10
 * digits, or 11 starting with 1, are a US number; any other country needs its
 * "+" and country code, which are kept.
 */
export function toE164(typed: string | null | undefined): string | null {
  if (!typed || typed.includes("(0)")) return null;
  const match = /^(\+?)(\d+)$/.exec(typed.replace(SEPARATORS, ""));
  if (!match) return null;
  const [, plus, digits] = match;

  if (plus && !digits.startsWith("1")) {
    return /^[2-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  }
  const national = plus || digits.length === 11 ? digits.replace(/^1/, "") : digits;
  return NANP.test(national) ? `+1${national}` : null;
}
