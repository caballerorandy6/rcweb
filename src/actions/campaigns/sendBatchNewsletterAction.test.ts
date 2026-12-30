import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  contact,
  campaignEmailLog,
  emailCampaign,
  batchSend,
  sendEmailWithQuota,
  claimNewCampaign,
  claimCampaignBatch,
  canSendTodayForCampaign,
} = vi.hoisted(() => ({
  contact: { findMany: vi.fn() },
  campaignEmailLog: { createMany: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
  emailCampaign: { update: vi.fn(), delete: vi.fn(), findUnique: vi.fn() },
  batchSend: vi.fn(),
  sendEmailWithQuota: vi.fn(),
  claimNewCampaign: vi.fn(),
  claimCampaignBatch: vi.fn(),
  canSendTodayForCampaign: vi.fn(),
}));

vi.mock("@/lib/projectUrl", () => ({ SITE_BASE_URL: "https://www.rcweb.dev" }));
vi.mock("@/lib/prisma", () => ({
  prisma: { contact, campaignEmailLog, emailCampaign, $transaction: vi.fn() },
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
  canSendTodayForCampaign,
  getCurrentQuota: vi.fn().mockResolvedValue({ available: 50, used: 0, limit: 90 }),
  TRANSACTIONAL_RESERVE: 10,
}));
vi.mock("@/lib/sendEmailWithQuota", () => ({ sendEmailWithQuota }));
vi.mock("@/lib/emailCampaign/lock", () => ({
  claimNewCampaign,
  claimCampaignBatch,
  releaseCampaignBatch: vi.fn(),
}));
vi.mock("@/actions/contacts/deleteFailedEmailsAction", () => ({ deleteFailedEmailsAction: vi.fn() }));
vi.mock("@/lib/reportError", () => ({ reportError: vi.fn() }));

import { COMPANY, COMPANY_POSTAL_ADDRESS } from "@/lib/company";
import { oneClickUnsubscribeUrl, unsubscribeUrl } from "@/lib/unsubscribe";
import { continueBatchCampaign, createAndSendBatchCampaign } from "./sendBatchNewsletterAction";

const SUBJECT = "News from RC Web";
const BODY = "<html><body><p>Hello</p></body></html>";
const CAMPAIGN_ID = "3f2b8c1e-7a4d-4e9b-9c1a-5d6e7f8a9b0c";
const UNSUBSCRIBE_HEADERS = (email: string) => ({
  "List-Unsubscribe": `<${oneClickUnsubscribeUrl(email)}>`,
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AUTH_SECRET", "test-secret");
  contact.findMany.mockResolvedValue([
    { name: "Ana", locale: "es", emails: [{ email: "ana@example.com" }] },
  ]);
  claimNewCampaign.mockResolvedValue({ ok: true, campaign: { id: "camp" } });
  batchSend.mockResolvedValue({ data: { data: [{ id: "re_1" }] }, error: null });
  sendEmailWithQuota.mockResolvedValue({ success: true });
});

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

describe("continueBatchCampaign", () => {
  beforeEach(() => {
    emailCampaign.findUnique.mockResolvedValue({
      id: CAMPAIGN_ID,
      subject: SUBJECT,
      htmlContent: BODY,
      status: "in_progress",
      emailsSent: 1,
      totalEmails: 2,
      lastBatchSentAt: new Date("2026-12-28T15:00:00Z"),
    });
    canSendTodayForCampaign.mockResolvedValue({ canSend: true });
    claimCampaignBatch.mockResolvedValue(true);
    campaignEmailLog.findMany.mockResolvedValue([{ emailAddress: "ana@example.com" }]);
    contact.findMany.mockResolvedValue([
      { name: "Ana", locale: "es", emails: [{ email: "ana@example.com" }] },
      { name: "Ben", locale: "en", emails: [{ email: "ben@example.com" }] },
    ]);
  });

  it("sends the rest of a campaign with the same reply address, footer and unsubscribe headers", async () => {
    const result = await continueBatchCampaign(CAMPAIGN_ID);
    expect(result).toMatchObject({ success: true, status: "completed", sentCount: 2 });

    const batch = batchSend.mock.calls[0][0];
    expect(batch).toHaveLength(1);
    const [email] = batch;
    expect(email.to).toBe("ben@example.com");
    expect(email.from).toBe("RC Web Solutions <no-reply@rcweb.dev>");
    expect(email.replyTo).toBe(COMPANY.contactEmail);
    expect(email.html).toContain(COMPANY_POSTAL_ADDRESS);
    expect(email.html).toContain(unsubscribeUrl("ben@example.com", "en"));
    expect(email.headers).toEqual(UNSUBSCRIBE_HEADERS("ben@example.com"));
  });
});
