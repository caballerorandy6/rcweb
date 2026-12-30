import { prisma } from "@/lib/prisma";
import { normalizeEmail } from "@/lib/contactEmail";
import { optOutEmail } from "@/lib/emailOptOut";
import type { EmailSuppressionReason } from "@/generated/prisma/enums";

// The addresses campaigns no longer write to: a hard bounce, a spam complaint
// or a block set by hand in Resend. The row belongs to the address, not to a
// contact, and nothing in the panel lifts it. This is the only module that
// writes the table. Transactional emails do not read it.

export type SuppressionEntry = {
  email: string;
  reason: EmailSuppressionReason;
  resendEmailId?: string | null;
  occurredAt?: Date | null;
};

// A complaint is the strongest reason: it also unsubscribes the contact
const WEIGHT: Record<EmailSuppressionReason, number> = { manual: 0, bounce: 1, complaint: 2 };

/** Every suppressed address (lowercased) with its reason. The table is small: one row per dead address */
export async function suppressedAddresses(): Promise<Map<string, EmailSuppressionReason>> {
  const rows = await prisma.emailSuppression.findMany({ select: { email: true, reason: true } });
  return new Map(rows.map((row) => [row.email, row.reason]));
}

/**
 * Saves the addresses Resend reports as dead. An address already saved keeps
 * its row, except that a complaint replaces a weaker reason. A complaint
 * counts as an unsubscribe: the contacts that own the address stop getting
 * marketing emails at every address. Returns how many addresses are new.
 */
export async function recordSuppressions(entries: SuppressionEntry[]): Promise<number> {
  const strongest = new Map<string, SuppressionEntry>();
  for (const entry of entries) {
    const email = normalizeEmail(entry.email);
    if (!email) continue;
    const seen = strongest.get(email);
    if (!seen || WEIGHT[entry.reason] > WEIGHT[seen.reason]) strongest.set(email, { ...entry, email });
  }
  if (strongest.size === 0) return 0;

  const known = await suppressedAddresses();
  const fresh = [...strongest.values()].filter((entry) => !known.has(entry.email));
  const nowComplaints = [...strongest.values()].filter(
    (entry) => entry.reason === "complaint" && known.has(entry.email) && known.get(entry.email) !== "complaint"
  );

  if (fresh.length > 0) {
    await prisma.emailSuppression.createMany({
      data: fresh.map(({ email, reason, resendEmailId, occurredAt }) => ({
        email,
        reason,
        resendEmailId: resendEmailId ?? null,
        occurredAt: occurredAt ?? null,
      })),
      skipDuplicates: true,
    });
  }
  if (nowComplaints.length > 0) {
    await prisma.emailSuppression.updateMany({
      where: { email: { in: nowComplaints.map((entry) => entry.email) } },
      data: { reason: "complaint" },
    });
  }
  for (const entry of [...fresh, ...nowComplaints]) {
    if (entry.reason === "complaint") await optOutEmail(entry.email);
  }
  return fresh.length;
}
