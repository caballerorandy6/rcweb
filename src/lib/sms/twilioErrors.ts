/**
 * Twilio error codes that mean the recipient's number itself is wrong, so it
 * is safe to drop it from the contact. Anything else (bad credentials, rate
 * limits, our own number, carrier filtering, a network error) is our problem
 * or a temporary one, and deleting the customer's phone would lose data.
 *
 * 21211: invalid 'To' phone number · 21614: 'To' is not a mobile number
 */
const BAD_RECIPIENT_CODES = new Set([21211, 21614]);

export function isBadRecipientError(code: number): boolean {
  return BAD_RECIPIENT_CODES.has(code);
}
