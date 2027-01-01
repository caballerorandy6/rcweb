import { beforeEach, describe, expect, it, vi } from "vitest";

const { contact, contactPhone, consent, emailSuppression } = vi.hoisted(() => ({
  emailSuppression: { findMany: vi.fn() },
  contact: { update: vi.fn(), findUnique: vi.fn() },
  contactPhone: { findMany: vi.fn() },
  consent: { grantSms: vi.fn(), withdrawSms: vi.fn(), isSmsStopped: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: { contact, contactPhone, emailSuppression } }));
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
  emailSuppression.findMany.mockResolvedValue([]);
  contact.findUnique.mockResolvedValue({ marketingConsent: false, emails: [{ email: "ana@example.com" }] });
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

  it("turns marketing emails on with no notice when no address is excluded", async () => {
    expect(await updateContactAction(CONTACT, { marketingConsent: true })).toEqual({ success: true });
  });

  it("tells the admin that a bounced address stays excluded when marketing emails are switched on", async () => {
    contact.findUnique.mockResolvedValue({
      marketingConsent: false,
      emails: [{ email: "Old@example.com" }, { email: "ana@example.com" }],
    });
    emailSuppression.findMany.mockResolvedValue([{ email: "old@example.com", reason: "bounce" }]);

    const result = await updateContactAction(CONTACT, { marketingConsent: true });

    expect(result).toEqual({ success: true, notice: "Saved. Campaigns will still skip Old@example.com bounced." });
    expect(contact.update).toHaveBeenCalled();
  });

  it("refuses to switch marketing emails on when every address bounced: the next check would switch them off", async () => {
    emailSuppression.findMany.mockResolvedValue([{ email: "ana@example.com", reason: "bounce" }]);

    const result = await updateContactAction(CONTACT, { marketingConsent: true });

    expect(result).toMatchObject({ success: false, error: expect.stringContaining("marketing emails stay off for this contact") });
    expect(contact.update).not.toHaveBeenCalled();
  });

  it("saves it with a notice when the only address is blocked in Resend", async () => {
    emailSuppression.findMany.mockResolvedValue([{ email: "ana@example.com", reason: "manual" }]);

    const result = await updateContactAction(CONTACT, { marketingConsent: true });

    expect(result).toMatchObject({ success: true, notice: expect.stringContaining("campaigns will still skip this contact") });
  });

  it("refuses to switch marketing emails on for a contact who reported spam", async () => {
    emailSuppression.findMany.mockResolvedValue([{ email: "ana@example.com", reason: "complaint" }]);

    const result = await updateContactAction(CONTACT, { name: "Ana", marketingConsent: true });

    expect(result).toMatchObject({ success: false, error: expect.stringContaining("counts as unsubscribing") });
    expect(contact.update).not.toHaveBeenCalled();
  });

  it("does not get in the way of other edits to a contact whose marketing emails are already on", async () => {
    contact.findUnique.mockResolvedValue({ marketingConsent: true, emails: [{ email: "ana@example.com" }] });
    emailSuppression.findMany.mockResolvedValue([{ email: "ana@example.com", reason: "bounce" }]);

    expect(await updateContactAction(CONTACT, { name: "Ana B", marketingConsent: true })).toEqual({ success: true });
  });
});
