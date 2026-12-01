/**
 * Which links count as someone reaching out, and the GA4 event each one
 * sends. One event name per channel so each can be marked as a key event.
 */

export type ContactKind = "phone" | "whatsapp" | "email";

const WHATSAPP_HOSTS = new Set(["wa.me", "api.whatsapp.com", "web.whatsapp.com"]);

export function classifyContactLink(href: string): ContactKind | null {
  const lower = href.trim().toLowerCase();
  if (lower.startsWith("tel:")) return "phone";
  if (lower.startsWith("mailto:")) return "email";
  if (!lower.startsWith("https://")) return null;
  try {
    return WHATSAPP_HOSTS.has(new URL(lower).hostname) ? "whatsapp" : null;
  } catch {
    return null;
  }
}

export function contactClickEvent(kind: ContactKind): string {
  return `${kind}_click`;
}

/** The message Calendly's inline widget posts when a meeting is booked */
export function isCalendlyBooking(origin: string, data: unknown): boolean {
  return (
    origin === "https://calendly.com" &&
    typeof data === "object" &&
    data !== null &&
    (data as { event?: unknown }).event === "calendly.event_scheduled"
  );
}
