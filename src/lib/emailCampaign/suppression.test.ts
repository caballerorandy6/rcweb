import { beforeEach, describe, expect, it, vi } from "vitest";

const { emailSuppression, optOutEmail } = vi.hoisted(() => ({
  emailSuppression: { findMany: vi.fn(), createMany: vi.fn(), updateMany: vi.fn() },
  optOutEmail: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { emailSuppression } }));
vi.mock("@/lib/emailOptOut", () => ({ optOutEmail }));

import { recordSuppressions } from "./suppression";

beforeEach(() => {
  vi.resetAllMocks();
  emailSuppression.findMany.mockResolvedValue([]);
});

describe("recordSuppressions", () => {
  it("saves a hard bounce by its lowercased address and leaves the contact's consent alone", async () => {
    const added = await recordSuppressions([{ email: " Gone@Example.com ", reason: "bounce", resendEmailId: "re_1" }]);

    expect(added).toBe(1);
    expect(emailSuppression.createMany).toHaveBeenCalledWith({
      data: [{ email: "gone@example.com", reason: "bounce", resendEmailId: "re_1", occurredAt: null }],
      skipDuplicates: true,
    });
    expect(optOutEmail).not.toHaveBeenCalled();
  });

  it("treats a spam complaint as an unsubscribe", async () => {
    await recordSuppressions([{ email: "angry@example.com", reason: "complaint" }]);

    expect(emailSuppression.createMany.mock.calls[0][0].data[0]).toMatchObject({ reason: "complaint" });
    expect(optOutEmail).toHaveBeenCalledWith("angry@example.com");
  });

  it("does not save an address twice", async () => {
    emailSuppression.findMany.mockResolvedValue([{ email: "gone@example.com", reason: "bounce" }]);

    expect(await recordSuppressions([{ email: "gone@example.com", reason: "bounce" }])).toBe(0);
    expect(emailSuppression.createMany).not.toHaveBeenCalled();
  });

  it("turns a bounce into a complaint when the person later reports spam", async () => {
    emailSuppression.findMany.mockResolvedValue([{ email: "ana@example.com", reason: "bounce" }]);

    await recordSuppressions([{ email: "ana@example.com", reason: "complaint" }]);

    expect(emailSuppression.updateMany).toHaveBeenCalledWith({
      where: { email: { in: ["ana@example.com"] } },
      data: { reason: "complaint" },
    });
    expect(optOutEmail).toHaveBeenCalledWith("ana@example.com");
  });

  it("keeps the complaint when Resend lists the same address twice", async () => {
    await recordSuppressions([
      { email: "ana@example.com", reason: "bounce" },
      { email: "ANA@example.com", reason: "complaint" },
    ]);

    expect(emailSuppression.createMany.mock.calls[0][0].data).toHaveLength(1);
    expect(emailSuppression.createMany.mock.calls[0][0].data[0].reason).toBe("complaint");
  });
});
