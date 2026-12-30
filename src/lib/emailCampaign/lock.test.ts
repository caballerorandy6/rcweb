import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";

const { campaign, transaction } = vi.hoisted(() => ({
  campaign: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  transaction: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { emailCampaign: campaign, $transaction: transaction } }));

import { claimCampaignBatch, claimNewCampaign } from "./lock";

const NOW = new Date("2026-12-13T17:00:00Z");
const DATA = { subject: "News", htmlContent: "<p>x</p>", totalEmails: 4 };

beforeEach(() => {
  vi.clearAllMocks();
  transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn({ emailCampaign: campaign }));
});

describe("claimNewCampaign", () => {
  it("creates the campaign as sending, with the batch time set", async () => {
    campaign.findFirst.mockResolvedValue(null);
    campaign.create.mockResolvedValue({ id: "c1" });

    const result = await claimNewCampaign(DATA, NOW);

    expect(result).toEqual({ ok: true, campaign: { id: "c1" } });
    expect(campaign.create.mock.calls[0][0].data).toMatchObject({ status: "sending", autoSend: true, lastBatchSentAt: NOW });
    expect(transaction.mock.calls[0][1]).toEqual({ isolationLevel: "Serializable" });
  });

  it("refuses while another batch is sending or the same subject was just created", async () => {
    campaign.findFirst.mockResolvedValue({ status: "completed" });

    const result = await claimNewCampaign(DATA, NOW);

    expect(result.ok).toBe(false);
    expect(campaign.create).not.toHaveBeenCalled();
    const where = campaign.findFirst.mock.calls[0][0].where;
    expect(where.OR[1]).toEqual({ subject: "News", createdAt: { gte: new Date("2026-12-13T16:50:00Z") } });
  });

  it("reports the driver adapter's write conflict as busy", async () => {
    transaction.mockRejectedValue(new Error("TransactionWriteConflict"));
    expect((await claimNewCampaign(DATA, NOW)).ok).toBe(false);
  });

  it("reports a lost serializable race as busy", async () => {
    transaction.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("conflict", { code: "P2034", clientVersion: "x" })
    );

    const result = await claimNewCampaign(DATA, NOW);

    expect(result.ok).toBe(false);
  });
});

describe("claimCampaignBatch", () => {
  it("takes the batch only of an active campaign that sent nothing today", async () => {
    campaign.updateMany.mockResolvedValue({ count: 1 });

    expect(await claimCampaignBatch("c1", NOW)).toBe(true);
    expect(campaign.updateMany).toHaveBeenCalledWith({
      where: {
        id: "c1",
        status: { in: ["in_progress", "sending"] },
        autoSend: true,
        OR: [{ lastBatchSentAt: null }, { lastBatchSentAt: { lt: new Date("2026-12-13T00:00:00Z") } }],
      },
      data: { status: "sending", lastBatchSentAt: NOW },
    });
  });

  it("returns false to the second request", async () => {
    campaign.updateMany.mockResolvedValue({ count: 0 });
    expect(await claimCampaignBatch("c1", NOW)).toBe(false);
  });
});
