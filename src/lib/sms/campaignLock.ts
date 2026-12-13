import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isSerializationConflict } from "@/lib/prismaErrors";

/** Name prefix of a real campaign; test sends use TEST_CAMPAIGN_PREFIX and never lock */
export const CAMPAIGN_PREFIX = "SMS Campaign";
export const TEST_CAMPAIGN_PREFIX = "SMS Test";

/** A second real campaign within this window is taken as a repeat */
export const SMS_CAMPAIGN_LOCK_MS = 10 * 60 * 1000;

const BUSY = "An SMS campaign was sent less than 10 minutes ago. Check the results before sending another one.";

/**
 * Records a real SMS campaign unless another one started a few minutes ago
 * (double click, second tab): every contact would get the text twice. The
 * check and the insert run in one serializable transaction.
 */
export async function claimSmsCampaign(
  now: Date = new Date()
): Promise<{ ok: true; campaign: { id: string } } | { ok: false; message: string }> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        const recent = await tx.smsCampaign.findFirst({
          where: {
            name: { startsWith: CAMPAIGN_PREFIX },
            sentAt: { gte: new Date(now.getTime() - SMS_CAMPAIGN_LOCK_MS) },
          },
          select: { id: true },
        });
        if (recent) {
          return { ok: false as const, message: BUSY };
        }
        const campaign = await tx.smsCampaign.create({
          data: { name: `${CAMPAIGN_PREFIX} - ${now.toLocaleDateString("en-US")}`, sentAt: now, smsSent: 0 },
          select: { id: true },
        });
        return { ok: true as const, campaign };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );
  } catch (error) {
    if (isSerializationConflict(error)) {
      return { ok: false, message: BUSY };
    }
    throw error;
  }
}
