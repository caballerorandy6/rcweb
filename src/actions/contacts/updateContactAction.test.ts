import { beforeEach, describe, expect, it, vi } from "vitest";

const { contact, contactPhone, consent } = vi.hoisted(() => ({
  contact: { update: vi.fn() },
  contactPhone: { findMany: vi.fn() },
  consent: { grantSms: vi.fn(), withdrawSms: vi.fn(), isSmsStopped: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: { contact, contactPhone } }));
vi.mock("@/lib/authGuard", () => ({ requireAdmin: async () => ({ authorized: true, userId: "admin" }) }));
vi.mock("@/lib/sms/consent", () => consent);

import { updateContactAction } from "./updateContactAction";

const CONTACT = "00000000-0000-4000-8000-000000000001";
const PHONE = "00000000-0000-4000-8000-000000000002";

beforeEach(() => {
  vi.resetAllMocks();
  contactPhone.findMany.mockResolvedValue([{ id: PHONE, phone: "+13465550100" }]);
  consent.isSmsStopped.mockResolvedValue(false);
  consent.grantSms.mockResolvedValue("granted");
});

describe("updateContactAction", () => {
  it("changes the email consent without touching the SMS permission", async () => {
    expect((await updateContactAction(CONTACT, { marketingConsent: false })).success).toBe(true);
    expect(contact.update).toHaveBeenCalledWith({ where: { id: CONTACT }, data: { marketingConsent: false } });
    expect(consent.withdrawSms).not.toHaveBeenCalled();
  });

  it("grants and withdraws SMS without touching the email consent", async () => {
    await updateContactAction(CONTACT, { sms: [{ phoneId: PHONE, granted: true }] });
    expect(consent.grantSms).toHaveBeenCalledWith("+13465550100", "admin");
    await updateContactAction(CONTACT, { sms: [{ phoneId: PHONE, granted: false }] });
    expect(consent.withdrawSms).toHaveBeenCalledWith("+13465550100");
    for (const [{ data }] of contact.update.mock.calls) expect(data).toEqual({});
  });

  it("saves nothing when the number texted STOP", async () => {
    consent.isSmsStopped.mockResolvedValue(true);
    const result = await updateContactAction(CONTACT, { name: "Ana", sms: [{ phoneId: PHONE, granted: true }] });
    expect(result).toMatchObject({ success: false, error: expect.stringContaining("texted STOP") });
    expect(contact.update).not.toHaveBeenCalled();
    expect(consent.grantSms).not.toHaveBeenCalled();
  });

  it("refuses a phone of another contact", async () => {
    contactPhone.findMany.mockResolvedValue([]);
    const result = await updateContactAction(CONTACT, { sms: [{ phoneId: PHONE, granted: true }] });
    expect(result.success).toBe(false);
    expect(contact.update).not.toHaveBeenCalled();
  });
});
