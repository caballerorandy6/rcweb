import * as Sentry from "@sentry/nextjs";
import { prisma } from "@/lib/prisma";

/**
 * Finishes the bookkeeping between a quote and its project. New projects
 * already accept their quote as they are created (acceptQuoteForProject); this
 * ties the project to the quote's lead when no other lead matched its email,
 * and links the pair when an interrupted run left them apart. Returns whether
 * it linked them. Idempotent and never throws: the payment is already recorded
 * and must not be retried because of bookkeeping.
 */
export async function markQuoteAccepted(
  quoteId: string,
  projectId: string
): Promise<boolean> {
  try {
    return await prisma.$transaction(async (tx) => {
      const quote = await tx.quote.findUnique({
        where: { id: quoteId },
        select: { status: true, projectId: true, contactId: true, acceptedAt: true },
      });

      if (!quote) {
        Sentry.captureMessage("Checkout metadata names a quote that does not exist", {
          level: "warning",
          tags: { feature: "quotes" },
          extra: { quoteId, projectId },
        });
        return false;
      }

      if (quote.projectId && quote.projectId !== projectId) {
        Sentry.captureMessage("Quote already belongs to another project", {
          level: "error",
          tags: { feature: "quotes" },
          extra: { quoteId, projectId, existingProjectId: quote.projectId },
        });
        return false;
      }

      const linking = quote.projectId === null;
      if (linking) {
        await tx.quote.update({
          where: { id: quoteId },
          data: {
            status: "accepted",
            acceptedAt: quote.acceptedAt ?? new Date(),
            projectId,
          },
        });
      }

      if (quote.contactId) {
        // linkProjectToContact() may already have matched the lead by email;
        // the quote's lead only fills the gap
        const project = await tx.project.findUniqueOrThrow({
          where: { id: projectId },
          select: { contactId: true },
        });
        if (!project.contactId) {
          await tx.project.update({
            where: { id: projectId },
            data: { contactId: quote.contactId },
          });
        }
        // A retry of an old event must not touch a lead that moved on since
        if (linking || !project.contactId) {
          await tx.contact.update({
            where: { id: quote.contactId },
            data: { leadStatus: "WON" },
          });
        }
      }

      return linking;
    });
  } catch (error) {
    console.error("Error marking quote as accepted:", error);
    Sentry.captureException(error, {
      tags: { feature: "quotes" },
      extra: { quoteId, projectId },
    });
    return false;
  }
}
