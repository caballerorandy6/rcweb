import type { Quote } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * The project of a stuck quote, when the interruption came after creating it
 * and before linking the two: same customer, plan and price, no quote of its
 * own, created after the quote was sent.
 */
export function findProjectOfStuckQuote(
  quote: Pick<Quote, "email" | "planName" | "totalAmount" | "sentAt" | "createdAt">
) {
  return prisma.project.findFirst({
    where: {
      email: quote.email,
      planName: quote.planName,
      totalAmount: quote.totalAmount,
      quote: { is: null },
      createdAt: { gte: quote.sentAt ?? quote.createdAt },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, projectCode: true },
  });
}
