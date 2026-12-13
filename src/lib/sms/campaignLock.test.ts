import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";

const { sms, transaction } = vi.hoisted(() => ({
  sms: { findFirst: vi.fn(), create: vi.fn() },
  transaction: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { smsCampaign: sms, $transaction: transaction } }));

import { claimSmsCampaign } from "./campaignLock";

const NOW = new Date("2026-12-13T17:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn({ smsCampaign: sms }));
});

describe("claimSmsCampaign", () => {
  it("records the campaign when none went out in the last 10 minutes", async () => {
    sms.findFirst.mockResolvedValue(null);
    sms.create.mockResolvedValue({ id: "s1" });

    expect(await claimSmsCampaign(NOW)).toEqual({ ok: true, campaign: { id: "s1" } });
    expect(sms.findFirst.mock.calls[0][0].where).toEqual({
      name: { startsWith: "SMS Campaign" },
      sentAt: { gte: new Date("2026-12-13T16:50:00Z") },
    });
    expect(transaction.mock.calls[0][1]).toEqual({ isolationLevel: "Serializable" });
  });

  it("refuses a second campaign inside the window", async () => {
    sms.findFirst.mockResolvedValue({ id: "s0" });

    expect((await claimSmsCampaign(NOW)).ok).toBe(false);
    expect(sms.create).not.toHaveBeenCalled();
  });

  it("treats a lost serializable race as busy", async () => {
    transaction.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("conflict", { code: "P2034", clientVersion: "x" })
    );
    expect((await claimSmsCampaign(NOW)).ok).toBe(false);
  });
});
