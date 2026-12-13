import { beforeEach, describe, expect, it, vi } from "vitest";

const { contact, smsCampaign, createMessage, deleteFailedPhonesAction, claimSmsCampaign } = vi.hoisted(() => ({
  claimSmsCampaign: vi.fn(),
  contact: { findMany: vi.fn(), updateMany: vi.fn() },
  smsCampaign: { create: vi.fn(), update: vi.fn() },
  createMessage: vi.fn(),
  deleteFailedPhonesAction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: { contact, smsCampaign } }));
vi.mock("@/lib/authGuard", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ authorized: true, userId: "admin" }),
}));
vi.mock("twilio", () => ({ default: () => ({ messages: { create: createMessage } }) }));
vi.mock("@/actions/contacts/deleteFailedPhonesAction", () => ({ deleteFailedPhonesAction }));
vi.mock("@/lib/sms/campaignLock", () => ({ claimSmsCampaign, TEST_CAMPAIGN_PREFIX: "SMS Test" }));

import { sendSmsCampaignAction } from "./sendSMSCampaignAction";

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  // 15:00 UTC = 9:00 or 10:00 in Houston: inside the sending window
  vi.setSystemTime(new Date("2026-12-14T17:00:00Z"));
  contact.findMany.mockResolvedValue([{ name: "Ana", phones: [{ phone: "+13465550100" }] }]);
  smsCampaign.create.mockResolvedValue({ id: "camp" });
  claimSmsCampaign.mockResolvedValue({ ok: true, campaign: { id: "camp" } });
});

describe("sendSmsCampaignAction", () => {
  it("sends nothing when another campaign went out a few minutes ago", async () => {
    claimSmsCampaign.mockResolvedValue({ ok: false, message: "An SMS campaign was sent less than 10 minutes ago." });
    const result = await sendSmsCampaignAction("Hello", false);
    expect(result).toEqual({ success: false, message: "An SMS campaign was sent less than 10 minutes ago." });
    expect(createMessage).not.toHaveBeenCalled();
  });

  it.each([["an empty message", "   "], ["a message over 480 characters", "x".repeat(481)]])(
    "rejects %s before reading contacts",
    async (_label, message) => {
      const result = await sendSmsCampaignAction(message, false);
      expect(result.success).toBe(false);
      expect(contact.findMany).not.toHaveBeenCalled();
    }
  );

  it("ignores a third argument asking to skip the 9-20 h window", async () => {
    vi.setSystemTime(new Date("2026-12-14T05:00:00Z")); // 23:00 in Houston
    const send = sendSmsCampaignAction as unknown as (m: string, t: boolean, skip: boolean) => ReturnType<typeof sendSmsCampaignAction>;
    const result = await send("Hello", false, true);
    expect(result.success).toBe(false);
    expect(result.message).toMatch(/between 9:00 AM and 8:00 PM/);
    expect(createMessage).not.toHaveBeenCalled();
  });

  it("keeps the phone when Twilio fails for a reason that is not the number", async () => {
    createMessage.mockRejectedValue(Object.assign(new Error("Authenticate"), { code: 20003 }));
    const result = await sendSmsCampaignAction("Hello", false);
    expect(result.success).toBe(false);
    expect(deleteFailedPhonesAction).not.toHaveBeenCalled();
  });

  it("drops a phone Twilio says is not a valid number", async () => {
    createMessage.mockRejectedValue(Object.assign(new Error("Invalid To"), { code: 21211 }));
    await sendSmsCampaignAction("Hello", false);
    expect(deleteFailedPhonesAction).toHaveBeenCalledWith(["+13465550100"]);
  });

  it("unsubscribes a number Twilio blocks because it replied STOP, and keeps it", async () => {
    createMessage.mockRejectedValue(Object.assign(new Error("Unsubscribed recipient"), { code: 21610 }));
    const result = await sendSmsCampaignAction("Hello", false);
    expect(contact.updateMany).toHaveBeenCalledWith({
      where: { phones: { some: { phone: { in: ["+13465550100", "3465550100"] } } } },
      data: { marketingConsent: false },
    });
    expect(deleteFailedPhonesAction).not.toHaveBeenCalled();
    expect(result.message).toMatch(/Replied STOP/);
  });

  it("does not record a campaign when there are no test numbers", async () => {
    vi.stubEnv("SMS_TEST_NUMBERS", "");
    const result = await sendSmsCampaignAction("Hello", true);
    expect(result.success).toBe(false);
    expect(smsCampaign.create).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
