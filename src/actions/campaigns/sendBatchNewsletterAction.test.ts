import { beforeEach, describe, expect, it, vi } from "vitest";

const { contact, campaignEmailLog, emailCampaign, batchSend, sendEmailWithQuota, claimNewCampaign } = vi.hoisted(() => ({
  contact: { findMany: vi.fn() },
  campaignEmailLog: { createMany: vi.fn(), deleteMany: vi.fn() },
  emailCampaign: { update: vi.fn(), delete: vi.fn() },
  batchSend: vi.fn(),
  sendEmailWithQuota: vi.fn(),
  claimNewCampaign: vi.fn(),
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
  canSendTodayForCampaign: vi.fn(),
  getCurrentQuota: vi.fn().mockResolvedValue({ available: 50, used: 0, limit: 90 }),
  TRANSACTIONAL_RESERVE: 10,
}));
vi.mock("@/lib/sendEmailWithQuota", () => ({ sendEmailWithQuota }));
vi.mock("@/lib/emailCampaign/lock", () => ({
  claimNewCampaign,
  claimCampaignBatch: vi.fn(),
  releaseCampaignBatch: vi.fn(),
}));
vi.mock("@/actions/contacts/deleteFailedEmailsAction", () => ({ deleteFailedEmailsAction: vi.fn() }));
vi.mock("@/lib/reportError", () => ({ reportError: vi.fn() }));

import { COMPANY, COMPANY_POSTAL_ADDRESS } from "@/lib/company";
import { oneClickUnsubscribeUrl, unsubscribeUrl } from "@/lib/unsubscribe";
import { createAndSendBatchCampaign } from "./sendBatchNewsletterAction";

const SUBJECT = "News from RC Web";
const BODY = "<html><body><p>Hello</p></body></html>";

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
    expect(email.subject).toBe(SUBJECT);
    expect(email.html).toContain(COMPANY.name);
    expect(email.html).toContain(COMPANY_POSTAL_ADDRESS);
    expect(email.html).toContain(unsubscribeUrl("ana@example.com", "es"));
    expect(email.headers).toEqual({
      "List-Unsubscribe": `<${oneClickUnsubscribeUrl("ana@example.com")}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });

  it("puts the same footer in the test copy for the admin", async () => {
    await createAndSendBatchCampaign(SUBJECT, BODY, true);
    const test = sendEmailWithQuota.mock.calls[0][0];
    expect(test.subject).toBe(`[TEST] ${SUBJECT}`);
    expect(test.html).toContain(COMPANY_POSTAL_ADDRESS);
    expect(test.html).toContain("/unsubscribe?");
    expect(batchSend).not.toHaveBeenCalled();
  });
});
