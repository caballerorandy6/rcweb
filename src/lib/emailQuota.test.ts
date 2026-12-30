import { beforeEach, describe, expect, it, vi } from "vitest";

const { quota } = vi.hoisted(() => ({
  quota: { createMany: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: { dailyEmailQuota: quota } }));

import { checkAndReserveEmailQuota, countEmails, getCurrentQuota } from "./emailQuota";

beforeEach(() => vi.clearAllMocks());

describe("countEmails", () => {
  it("adds to today's figure in one statement and without a ceiling", async () => {
    await countEmails(1);

    expect(quota.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
    expect(quota.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { date: expect.any(Date) },
      data: { emailsSent: { increment: 1 } },
    });
  });

  it("leaves a campaign with nothing available, never a negative figure, once past the limit", async () => {
    quota.findUnique.mockResolvedValue({ emailsSent: 104 });

    expect(await getCurrentQuota({ campaign: true })).toMatchObject({ used: 104, available: 0 });
  });
});

describe("checkAndReserveEmailQuota", () => {
  it("creates today's row without failing when it already exists", async () => {
    quota.updateMany.mockResolvedValue({ count: 1 });
    quota.findUnique.mockResolvedValue({ emailsSent: 5 });

    await checkAndReserveEmailQuota(2);

    expect(quota.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
  });

  it("reserves with a single conditional increment", async () => {
    quota.updateMany.mockResolvedValue({ count: 1 });
    quota.findUnique.mockResolvedValue({ emailsSent: 12 });

    const result = await checkAndReserveEmailQuota(2);

    expect(quota.updateMany).toHaveBeenCalledWith({
      where: { date: expect.any(Date), emailsSent: { lte: 98 } },
      data: { emailsSent: { increment: 2 } },
    });
    expect(result).toEqual({ canSend: true, available: 88, reserved: 2 });
  });

  it("refuses when the increment matched nothing (limit reached)", async () => {
    quota.updateMany.mockResolvedValue({ count: 0 });
    quota.findUnique.mockResolvedValue({ emailsSent: 99 });

    const result = await checkAndReserveEmailQuota(2);

    expect(result.canSend).toBe(false);
    expect(result.available).toBe(1);
    expect(result.reserved).toBe(0);
  });

  it("stops a campaign 20 emails before the daily limit", async () => {
    quota.updateMany.mockResolvedValue({ count: 0 });
    quota.findUnique.mockResolvedValue({ emailsSent: 79 });

    const result = await checkAndReserveEmailQuota(2, { campaign: true });

    expect(quota.updateMany.mock.calls[0][0].where.emailsSent).toEqual({ lte: 78 });
    expect(result).toMatchObject({ canSend: false, available: 1 });
    expect(result.message).toMatch(/campaign/);
  });

  it("lets a single transactional email use the reserve", async () => {
    quota.updateMany.mockResolvedValue({ count: 1 });
    quota.findUnique.mockResolvedValue({ emailsSent: 81 });

    expect((await checkAndReserveEmailQuota(1)).canSend).toBe(true);
    expect(quota.updateMany.mock.calls[0][0].where.emailsSent).toEqual({ lte: 99 });
  });

  it("rejects a non-positive count without touching the database", async () => {
    const result = await checkAndReserveEmailQuota(0);
    expect(result.canSend).toBe(false);
    expect(quota.updateMany).not.toHaveBeenCalled();
  });
});
