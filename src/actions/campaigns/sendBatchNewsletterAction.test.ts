import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  contact,
  campaignEmailLog,
  emailCampaign,
  batchSend,
  sendEmailWithQuota,
  claimNewCampaign,
  emailSuppression,
  checkCampaignDelivery,
  campaignDelivery,
} = vi.hoisted(() => ({
  emailSuppression: { findMany: vi.fn() },
  checkCampaignDelivery: vi.fn(),
  campaignDelivery: vi.fn(),
  contact: { findMany: vi.fn() },
  campaignEmailLog: { createMany: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
  emailCampaign: { update: vi.fn(), delete: vi.fn(), findUnique: vi.fn() },
  batchSend: vi.fn(),
  sendEmailWithQuota: vi.fn(),
  claimNewCampaign: vi.fn(),
}));

vi.mock("@/lib/projectUrl", () => ({ SITE_BASE_URL: "https://www.rcweb.dev" }));
vi.mock("@/lib/prisma", () => ({
  prisma: { contact, campaignEmailLog, emailCampaign, emailSuppression, $transaction: vi.fn() },
}));
vi.mock("@/lib/authGuard", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ authorized: true, userId: "admin" }),
}));
vi.mock("resend", () => ({
  Resend: class {
    batch = { send: batchSend };
  },
}));
vi.mock("@/lib/emailQuota", () => ({
  checkAndReserveEmailQuota: vi.fn().mockResolvedValue({ canSend: true, reserved: 1 }),
  releaseEmailQuota: vi.fn(),
  getCurrentQuota: vi.fn().mockResolvedValue({ available: 50, used: 0, limit: 90 }),
  TRANSACTIONAL_RESERVE: 10,
}));
vi.mock("@/lib/sendEmailWithQuota", () => ({ sendEmailWithQuota }));
vi.mock("@/lib/emailCampaign/lock", async (original) => ({ ...(await original<object>()), claimNewCampaign }));
vi.mock("@/lib/deleteContactEmails", () => ({ deleteContactEmails: vi.fn() }));
vi.mock("@/lib/emailCampaign/delivery", () => ({ checkCampaignDelivery, campaignDelivery }));
vi.mock("@/lib/reportError", () => ({ reportError: vi.fn() }));

import { COMPANY, COMPANY_POSTAL_ADDRESS } from "@/lib/company";
import { oneClickUnsubscribeUrl, unsubscribeUrl } from "@/lib/unsubscribe";
import { createAndSendBatchCampaign } from "./sendBatchNewsletterAction";

const SUBJECT = "News from RC Web";
const BODY = "<html><body><p>Hello</p></body></html>";
const UNSUBSCRIBE_HEADERS = (email: string) => ({
  "List-Unsubscribe": `<${oneClickUnsubscribeUrl(email)}>`,
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AUTH_SECRET", "test-secret");
  campaignEmailLog.findMany.mockResolvedValue([]);
  contact.findMany.mockResolvedValue([
    { name: "Ana", locale: "es", emails: [{ email: "ana@example.com" }] },
  ]);
  claimNewCampaign.mockResolvedValue({ ok: true, campaign: { id: "camp" } });
  batchSend.mockResolvedValue({ data: { data: [{ id: "re_1" }] }, error: null });
  sendEmailWithQuota.mockResolvedValue({ success: true });
  emailSuppression.findMany.mockResolvedValue([]);
  checkCampaignDelivery.mockResolvedValue({ ok: true, updated: 0, suppressed: 0 });
  campaignDelivery.mockResolvedValue(new Map());
});

const RESEND_DOWN = {
  ok: false,
  code: "unavailable",
  message: "No emails were sent. Bounces could not be checked in Resend (fetch failed). Try again in a few minutes.",
};

describe("createAndSendBatchCampaign", () => {
  it("emails only the contacts whose marketing emails are on, so an unsubscribe holds on the next send", async () => {
    await createAndSendBatchCampaign(SUBJECT, BODY);
    expect(contact.findMany.mock.calls[0][0].where).toMatchObject({ marketingConsent: true });
  });

  it("sends each copy with the sender, the postal address and that recipient's unsubscribe link", async () => {
    const result = await createAndSendBatchCampaign(SUBJECT, BODY);
    expect(result.success).toBe(true);

    const [email] = batchSend.mock.calls[0][0];
    expect(email.to).toBe("ana@example.com");
    expect(email.from).toBe(`${COMPANY.name.replace(" LLC", "")} <no-reply@rcweb.dev>`);
    expect(email.replyTo).toBe(COMPANY.contactEmail);
    expect(email.subject).toBe(SUBJECT);
    expect(email.html).toContain(COMPANY.name);
    expect(email.html).toContain(COMPANY_POSTAL_ADDRESS);
    expect(email.html).toContain(unsubscribeUrl("ana@example.com", "es"));
    expect(email.headers).toEqual(UNSUBSCRIBE_HEADERS("ana@example.com"));
    // Only what Resend takes: the contact's name stays in our log
    expect(Object.keys(email).sort()).toEqual(["from", "headers", "html", "replyTo", "subject", "to"]);
  });

  it("asks Resend about earlier campaign emails before sending, and skips the addresses that bounced", async () => {
    contact.findMany.mockResolvedValue([
      { name: "Ana", locale: "es", emails: [{ email: "old@example.com" }, { email: "ana@example.com" }] },
      { name: "Ben", locale: "en", emails: [{ email: "gone@example.com" }] },
    ]);
    emailSuppression.findMany.mockResolvedValue([
      { email: "old@example.com", reason: "bounce" },
      { email: "gone@example.com", reason: "complaint" },
    ]);

    const result = await createAndSendBatchCampaign(SUBJECT, BODY);

    expect(result.success).toBe(true);
    expect(checkCampaignDelivery.mock.invocationCallOrder[0]).toBeLessThan(batchSend.mock.invocationCallOrder[0]);
    expect(batchSend.mock.calls[0][0].map((email: { to: string }) => email.to)).toEqual(["ana@example.com"]);
    expect(claimNewCampaign.mock.calls[0][0].totalEmails).toBe(1);
  });

  it("sends nothing and creates no campaign when Resend cannot be asked", async () => {
    checkCampaignDelivery.mockResolvedValue(RESEND_DOWN);

    const result = await createAndSendBatchCampaign(SUBJECT, BODY);

    expect(result).toEqual({ success: false, message: RESEND_DOWN.message });
    expect(claimNewCampaign).not.toHaveBeenCalled();
    expect(batchSend).not.toHaveBeenCalled();
  });

  it("puts the same footer in the test copy for the admin", async () => {
    await createAndSendBatchCampaign(SUBJECT, BODY, true);
    const test = sendEmailWithQuota.mock.calls[0][0];
    expect(test.subject).toBe(`[TEST] ${SUBJECT}`);
    expect(test.from).toBe("RC Web Solutions <no-reply@rcweb.dev>");
    expect(test.replyTo).toBe(COMPANY.contactEmail);
    expect(test.html).toContain(COMPANY_POSTAL_ADDRESS);
    expect(test.html).toContain("/unsubscribe?");
    expect(batchSend).not.toHaveBeenCalled();
  });
});
