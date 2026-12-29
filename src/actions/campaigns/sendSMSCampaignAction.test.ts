import { beforeEach, describe, expect, it, vi } from "vitest";

const { contactPhone, smsCampaign, createMessage, deleteFailedPhonesAction, claimSmsCampaign } = vi.hoisted(() => ({
  claimSmsCampaign: vi.fn(),
  contactPhone: { findMany: vi.fn(), updateMany: vi.fn() },
  smsCampaign: { create: vi.fn(), update: vi.fn() },
  createMessage: vi.fn(),
  deleteFailedPhonesAction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: { contactPhone, smsCampaign } }));
vi.mock("@/lib/authGuard", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ authorized: true, userId: "admin" }),
}));
vi.mock("twilio", () => ({ default: () => ({ messages: { create: createMessage } }) }));
vi.mock("@/actions/contacts/deleteFailedPhonesAction", () => ({ deleteFailedPhonesAction }));
vi.mock("@/lib/sms/campaignLock", () => ({ claimSmsCampaign, TEST_CAMPAIGN_PREFIX: "SMS Test" }));

import { requireAdmin } from "@/lib/authGuard";
import { sendSmsCampaignAction } from "./sendSMSCampaignAction";

const HOUSTON_NUMBER = "+13465550100";

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.mocked(requireAdmin).mockResolvedValue({ authorized: true, userId: "admin" } as never);
  // Monday, 11:00 in Houston: the sending hours open
  vi.setSystemTime(new Date("2026-12-14T17:00:00Z"));
  contactPhone.findMany.mockResolvedValue([{ id: "p1", phone: HOUSTON_NUMBER, smsConsent: "granted" }]);
  createMessage.mockResolvedValue({ sid: "SM1", status: "queued" });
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
      expect(contactPhone.findMany).not.toHaveBeenCalled();
    }
  );

  it("ignores a third argument asking to skip the sending hours", async () => {
    vi.setSystemTime(new Date("2026-12-14T05:00:00Z")); // 23:00 in Houston
    const send = sendSmsCampaignAction as unknown as (m: string, t: boolean, skip: boolean) => ReturnType<typeof sendSmsCampaignAction>;
    const result = await send("Hello", false, true);
    expect(result.success).toBe(false);
    expect(result.message).toMatch(/Monday to Saturday from 11:00 AM to 8:00 PM and Sunday from 2:00 PM/);
    expect(result.message).toMatch(/on Monday, December 14 at 11:00 AM/);
    expect(createMessage).not.toHaveBeenCalled();
    expect(claimSmsCampaign).not.toHaveBeenCalled();
  });

  it("texts only the numbers with SMS permission", async () => {
    contactPhone.findMany.mockResolvedValue([
      { id: "p1", phone: HOUSTON_NUMBER, smsConsent: "granted" },
      { id: "p2", phone: "+17135550111", smsConsent: "stopped" },
    ]);
    const result = await sendSmsCampaignAction("Hello", false);
    expect(contactPhone.findMany.mock.calls[0][0].where).toEqual({ smsConsent: { in: ["granted", "stopped"] } });
    expect(createMessage.mock.calls.map(([sms]) => sms.to)).toEqual([HOUSTON_NUMBER]);
    expect(result).toMatchObject({ success: true, sentCount: 1 });
  });

  it("sends nothing and records no campaign when no number has permission", async () => {
    contactPhone.findMany.mockResolvedValue([]);
    const result = await sendSmsCampaignAction("Hello", false);
    expect(result.success).toBe(false);
    expect(claimSmsCampaign).not.toHaveBeenCalled();
  });

  it("asks Twilio to drop a text still queued when the hours end", async () => {
    vi.setSystemTime(new Date("2026-12-15T01:50:00Z")); // 19:50 in Houston
    await sendSmsCampaignAction("Hello", false);
    expect(createMessage.mock.calls[0][0].validityPeriod).toBe(600);
  });

  it("stops in the middle when the hours end and says how many were left", async () => {
    vi.setSystemTime(new Date("2026-12-15T01:54:00Z")); // 19:54 in Houston
    contactPhone.findMany.mockResolvedValue(
      ["+13465550100", "+13465550101", "+13465550102"].map((phone) => ({ id: phone, phone, smsConsent: "granted" }))
    );
    createMessage.mockImplementation(async () => {
      vi.setSystemTime(new Date("2026-12-15T01:59:55Z"));
      return { sid: "SM1", status: "queued" };
    });
    const result = await sendSmsCampaignAction("Hello", false);
    expect(createMessage).toHaveBeenCalledOnce();
    expect(result.message).toMatch(/2 not sent: the sending hours ended/);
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

  it("stops only the texts of a number Twilio blocks because it replied STOP, and keeps it", async () => {
    createMessage.mockRejectedValue(Object.assign(new Error("Unsubscribed recipient"), { code: 21610 }));
    const result = await sendSmsCampaignAction("Hello", false);
    expect(contactPhone.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: { in: ["p1"] }, smsConsent: { not: "stopped" } },
      data: { smsConsent: "stopped", smsConsentAt: new Date(), smsConsentSource: "twilio_block" },
    });
    expect(deleteFailedPhonesAction).not.toHaveBeenCalled();
    expect(result.message).toMatch(/Replied STOP/);
  });

  it("sends a test at any hour, without asking for anybody's permission", async () => {
    vi.stubEnv("SMS_TEST_NUMBERS", "+13465550177");
    vi.setSystemTime(new Date("2026-12-14T05:00:00Z")); // 23:00 in Houston
    const result = await sendSmsCampaignAction("Hello", true);
    expect(result.success).toBe(true);
    expect(createMessage.mock.calls.map(([sms]) => sms.to)).toEqual(["+13465550177"]);
    expect(contactPhone.findMany).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it("does not record a campaign when there are no test numbers", async () => {
    vi.stubEnv("SMS_TEST_NUMBERS", "");
    const result = await sendSmsCampaignAction("Hello", true);
    expect(result.success).toBe(false);
    expect(smsCampaign.create).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
