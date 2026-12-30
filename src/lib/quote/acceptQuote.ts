import * as Sentry from "@sentry/nextjs";
import type { Prisma } from "@/generated/prisma/client";

/**
 * The quote cannot take the project that was about to be created from it.
 * `projectId` is the project it already has, or null when the quote is no
 * longer what the caller read (cancelled, edited, deleted).
 */
export class QuoteUnavailableError extends Error {
  constructor(
    readonly quoteId: string,
    readonly projectId: string | null
  ) {
    super(projectId ? "The quote already has a project" : "The quote is no longer open");
    this.name = "QuoteUnavailableError";
  }
}

/**
 * Accepts a quote for the project just created, in the same transaction: both
 * are saved or neither is. The condition travels in the UPDATE, so when the
 * deposit is paid by card and recorded by hand at the same moment (or
 * confirmed from two tabs) the database lets one project through and the other
 * is undone with this error. Nothing is reserved beforehand, so a process that
 * dies halfway leaves the quote as it was.
 *
 * `mustBeOpen` is for the admin: the quote has to be still sent and at the
 * price they saw. Stripe already has the customer's money, so the webhook
 * takes any quote without a project.
 */
export async function acceptQuoteForProject(
  tx: Prisma.TransactionClient,
  quoteId: string,
  project: { id: string; totalAmount: number },
  { mustBeOpen = false }: { mustBeOpen?: boolean } = {}
): Promise<void> {
  const { count } = await tx.quote.updateMany({
    where: {
      id: quoteId,
      projectId: null,
      ...(mustBeOpen && { status: "sent", totalAmount: project.totalAmount }),
    },
    data: { status: "accepted", acceptedAt: new Date(), projectId: project.id },
  });

  const quote = await tx.quote.findUnique({
    where: { id: quoteId },
    select: { projectId: true, contactId: true },
  });

  if (count === 1) {
    if (quote?.contactId) {
      await tx.contact.updateMany({ where: { id: quote.contactId }, data: { leadStatus: "WON" } });
    }
    return;
  }

  if (!quote && !mustBeOpen) {
    // The customer has paid: the project goes ahead without its quote
    Sentry.captureMessage("Checkout metadata names a quote that does not exist", {
      level: "warning",
      tags: { feature: "quotes" },
      extra: { quoteId, projectId: project.id },
    });
    return;
  }
  throw new QuoteUnavailableError(quoteId, quote?.projectId ?? null);
}
