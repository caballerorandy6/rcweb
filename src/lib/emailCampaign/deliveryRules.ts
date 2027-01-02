// What a campaign email ended as, and when a batch bounced too much. No
// database import: the server and the admin's Newsletter panel read the same
// rules.

/** Above this share of bounces in the last batch, the next one needs an explicit yes */
export const BOUNCE_RATE_LIMIT = 0.05;

export type DeliveryStatus = "delivered" | "bounced" | "complained" | "suppressed";

/**
 * The log status for Resend's last event of an email, or null while there is
 * nothing final to record: queued, sent and delivery_delayed (a temporary
 * problem, Resend keeps trying) leave the log as it is.
 */
export function deliveryStatusFor(lastEvent: string): DeliveryStatus | null {
  switch (lastEvent) {
    case "delivered":
    case "opened":
    case "clicked":
      return "delivered";
    case "bounced":
      return "bounced";
    case "complained":
      return "complained";
    case "suppressed":
      return "suppressed";
    default:
      return null;
  }
}

export type DeliveryCounts = {
  /** Accepted by Resend, result not known yet */
  awaiting: number;
  delivered: number;
  bounced: number;
  complained: number;
  /** Held back by Resend: the address was already on its suppression list */
  suppressed: number;
};

export const NO_DELIVERY: DeliveryCounts = { awaiting: 0, delivered: 0, bounced: 0, complained: 0, suppressed: 0 };

/** Adds up log rows grouped by status. Emails Resend never accepted ("failed") are not part of the batch */
export function countDelivery(rows: { status: string; count: number }[]): DeliveryCounts {
  const counts = { ...NO_DELIVERY };
  for (const { status, count } of rows) {
    if (status === "sent" || status === "pending") counts.awaiting += count;
    else if (status === "delivered" || status === "bounced" || status === "complained" || status === "suppressed") {
      counts[status] += count;
    }
  }
  return counts;
}

export const deliveryTotal = (c: DeliveryCounts) => c.awaiting + c.delivered + c.bounced + c.complained + c.suppressed;

/** Share of a batch that bounced, 0 for an empty batch */
export function bounceRate(counts: DeliveryCounts): number {
  const total = deliveryTotal(counts);
  return total === 0 ? 0 : counts.bounced / total;
}

export const isOverBounceLimit = (counts: DeliveryCounts) => bounceRate(counts) > BOUNCE_RATE_LIMIT;

/** 0.1 → "10%", 0.0625 → "6.3%" */
export function formatRate(rate: number): string {
  return `${Math.round(rate * 1000) / 10}%`;
}

export type SuppressionReason = "bounce" | "complaint" | "manual";

/**
 * True when a contact has no address left that works and at least one of them
 * bounced for good: marketing emails are turned off. One entry per address,
 * null for the ones that work.
 */
export const hasOnlyDeadAddresses = (reasons: (SuppressionReason | null | undefined)[]): boolean =>
  reasons.every((reason) => !!reason) && reasons.includes("bounce");

/** How the panel names why campaigns skip an address */
export const SUPPRESSION_LABELS: Record<SuppressionReason, string> = {
  bounce: "Bounced",
  complaint: "Spam complaint",
  manual: "Blocked in Resend",
};

/** The same, inside a sentence: "ana@example.com bounced" */
export const SUPPRESSION_VERBS: Record<SuppressionReason, string> = {
  bounce: "bounced",
  complaint: "reported our email as spam",
  manual: "is blocked in Resend",
};
