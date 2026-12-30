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
  claimCampaignBatch: vi.fn(),
  canSendTodayForCampaign: vi.fn(),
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
vi.mock("@/lib/emailCampaign/delivery", () => ({ checkCampaignDelivery, campaignDelivery }));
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
  emailSuppression.findMany.mockResolvedValue([]);
  checkCampaignDelivery.mockResolvedValue({ ok: true, updated: 0, suppressed: 0 });
  campaignDelivery.mockResolvedValue(new Map());
});

const RESEND_DOWN = {
  ok: false,
  code: "unavailable",
  message: "No emails were sent. Bounces could not be checked in Resend (fetch failed). Try again in a few minutes.",
};
const batchOf = (bounced: number, delivered: number) =>
  new Map([[CAMPAIGN_ID, { lastBatch: { awaiting: 0, delivered, bounced, complained: 0, suppressed: 0 } }]]);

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

  it("resumes a campaign without repeating anyone, whatever happened to their email", async () => {
    // Five went out in earlier batches; their logs now say how they ended
    campaignEmailLog.findMany.mockResolvedValue(
      ["sent@example.com", "Delivered@example.com", "bounced@example.com", "complained@example.com", "pending@example.com"].map(
        (emailAddress) => ({ emailAddress })
      )
    );
    contact.findMany.mockResolvedValue(
      ["sent", "delivered", "bounced", "complained", "pending", "next"].map((name) => ({
        name,
        locale: "en",
        emails: [{ email: `${name}@example.com` }],
      }))
    );

    const result = await continueBatchCampaign(CAMPAIGN_ID);

    expect(result.success).toBe(true);
    expect(campaignEmailLog.findMany.mock.calls[0][0].where).toEqual({ campaignId: CAMPAIGN_ID, status: { not: "failed" } });
    expect(batchSend.mock.calls[0][0].map((email: { to: string }) => email.to)).toEqual(["next@example.com"]);
  });

  it("leaves out an address that bounced in the meantime, and keeps the contact's other address", async () => {
    contact.findMany.mockResolvedValue([
      { name: "Ana", locale: "es", emails: [{ email: "ana@example.com" }] },
      { name: "Ben", locale: "en", emails: [{ email: "ben-old@example.com" }, { email: "ben@example.com" }] },
      { name: "Cy", locale: "en", emails: [{ email: "cy@example.com" }] },
    ]);
    emailSuppression.findMany.mockResolvedValue([
      { email: "ben-old@example.com", reason: "bounce" },
      { email: "cy@example.com", reason: "bounce" },
    ]);

    const result = await continueBatchCampaign(CAMPAIGN_ID);

    expect(batchSend.mock.calls[0][0].map((email: { to: string }) => email.to)).toEqual(["ben@example.com"]);
    // Nobody is left to write to: the campaign ends
    expect(result).toMatchObject({ success: true, status: "completed" });
  });

  it("sends nothing and does not take the batch when Resend cannot be asked", async () => {
    checkCampaignDelivery.mockResolvedValue(RESEND_DOWN);

    const result = await continueBatchCampaign(CAMPAIGN_ID);

    expect(result).toMatchObject({ success: false, message: RESEND_DOWN.message, sentCount: 1, status: "in_progress" });
    expect(claimCampaignBatch).not.toHaveBeenCalled();
    expect(batchSend).not.toHaveBeenCalled();
  });

  it("waits for an explicit yes when the last batch bounced over 5%", async () => {
    campaignDelivery.mockResolvedValue(batchOf(8, 72));

    const result = await continueBatchCampaign(CAMPAIGN_ID);

    expect(result).toMatchObject({ success: false, needsBounceConfirmation: true });
    expect(result.message).toContain("8 of the 80 emails in the last batch bounced (10%; the limit is 5%)");
    expect(claimCampaignBatch).not.toHaveBeenCalled();
    expect(batchSend).not.toHaveBeenCalled();
  });

  it("sends the batch once the admin confirms", async () => {
    campaignDelivery.mockResolvedValue(batchOf(8, 72));

    const result = await continueBatchCampaign(CAMPAIGN_ID, { confirmHighBounceRate: true });

    expect(result.success).toBe(true);
    expect(batchSend).toHaveBeenCalledTimes(1);
  });

  it("asks for nothing when the last batch bounced 5% or less", async () => {
    campaignDelivery.mockResolvedValue(batchOf(4, 76));

    expect((await continueBatchCampaign(CAMPAIGN_ID)).success).toBe(true);
  });
});
