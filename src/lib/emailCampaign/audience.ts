import { prisma } from "@/lib/prisma";
import { normalizeEmail } from "@/lib/contactEmail";
import { campaignRecipients, type CampaignRecipient } from "@/lib/emailCampaign/recipients";

/**
 * Who each campaign already wrote to and who is left right now. The list is
 * read fresh every time, so a contact who joins with marketing emails on
 * enters the next batch, and one who unsubscribes or bounces leaves it.
 */
export async function campaignAudiences(
  campaignIds: string[]
): Promise<Map<string, { sent: number; remaining: CampaignRecipient[] }>> {
  if (campaignIds.length === 0) return new Map();

  // Every address already written to, whatever happened to the email
  // afterwards. "pending" is a batch whose answer never came: it may have gone
  // out, so it counts as sent. Only "failed" (Resend did not take it) may be
  // tried again
  const [logs, { recipients }] = await Promise.all([
    prisma.campaignEmailLog.findMany({
      where: { campaignId: { in: campaignIds }, status: { not: "failed" } },
      select: { campaignId: true, emailAddress: true },
    }),
    campaignRecipients(),
  ]);

  const written = new Map(campaignIds.map((id) => [id, new Set<string>()]));
  for (const log of logs) written.get(log.campaignId)?.add(normalizeEmail(log.emailAddress));

  return new Map(
    [...written].map(([id, addresses]) => [
      id,
      { sent: addresses.size, remaining: recipients.filter(({ to }) => !addresses.has(normalizeEmail(to))) },
    ])
  );
}

export async function campaignAudience(campaignId: string) {
  return (await campaignAudiences([campaignId])).get(campaignId)!;
}
