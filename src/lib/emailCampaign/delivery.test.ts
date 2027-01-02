import { beforeEach, describe, expect, it, vi } from "vitest";

const { campaignEmailLog, emailCampaign, emailsList, suppressionsList, recordSuppressions, optOutBouncedContacts } = vi.hoisted(() => ({
  campaignEmailLog: { findMany: vi.fn(), updateMany: vi.fn(), groupBy: vi.fn() },
  emailCampaign: { updateMany: vi.fn() },
  emailsList: vi.fn(),
  suppressionsList: vi.fn(),
  recordSuppressions: vi.fn(),
  optOutBouncedContacts: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { campaignEmailLog, emailCampaign } }));
vi.mock("resend", () => ({
  Resend: class {
    emails = { list: emailsList };
    suppressions = { list: suppressionsList };
  },
}));
vi.mock("@/lib/emailCampaign/suppression", () => ({ recordSuppressions, optOutBouncedContacts }));

import { campaignDelivery, checkCampaignDelivery, parseResendDate } from "./delivery";

const NOW = new Date("2026-12-31T15:00:00Z");
const SENT_AT = new Date("2026-12-30T16:00:00Z");
const log = (n: number, emailAddress: string) => ({ id: `log${n}`, resendId: `re_${n}`, emailAddress, sentAt: SENT_AT });
const page = <T,>(data: T[], has_more = false) => ({ data: { object: "list", has_more, data }, error: null });
const sent = (n: number, last_event: string) => ({ id: `re_${n}`, last_event, created_at: "2026-12-30 16:00:01.123456+00" });
const statusOf = (id: string) =>
  campaignEmailLog.updateMany.mock.calls.find(([{ where }]) => where.id?.in?.includes(id))?.[0].data.status;

beforeEach(() => {
  vi.resetAllMocks();
  campaignEmailLog.updateMany.mockResolvedValue({ count: 1 });
  recordSuppressions.mockResolvedValue(0);
  optOutBouncedContacts.mockResolvedValue(0);
  suppressionsList.mockResolvedValue(page([]));
  emailsList.mockResolvedValue(page([]));
});

describe("checkCampaignDelivery", () => {
  it("asks only about campaign emails of the last week that have no result yet", async () => {
    campaignEmailLog.findMany.mockResolvedValue([]);
    await checkCampaignDelivery(NOW);
    expect(campaignEmailLog.findMany.mock.calls[0][0].where).toEqual({
      status: "sent",
      resendId: { not: null },
      sentAt: { gte: new Date("2026-12-24T15:00:00Z") },
    });
    expect(emailsList).not.toHaveBeenCalled();
  });

  it("excludes the address of a hard bounce and marks its email as bounced", async () => {
    campaignEmailLog.findMany.mockResolvedValue([log(1, "gone@example.com"), log(2, "ok@example.com")]);
    emailsList.mockResolvedValue(page([sent(1, "bounced"), sent(2, "delivered")]));
    suppressionsList.mockResolvedValue(
      page([{ id: "s1", email: "gone@example.com", origin: "bounce", source_id: "re_1", created_at: "2026-12-30 16:01:00.000+00" }])
    );
    recordSuppressions.mockResolvedValue(1);

    const result = await checkCampaignDelivery(NOW);

    expect(result).toMatchObject({ ok: true, suppressed: 1 });
    expect(statusOf("log1")).toBe("bounced");
    expect(statusOf("log2")).toBe("delivered");
    expect(recordSuppressions).toHaveBeenCalledWith([
      { email: "gone@example.com", reason: "bounce", resendEmailId: "re_1", occurredAt: new Date("2026-12-30T16:01:00.000Z") },
    ]);
  });

  it("does not exclude a temporary bounce or a delayed email", async () => {
    campaignEmailLog.findMany.mockResolvedValue([log(1, "full@example.com"), log(2, "slow@example.com")]);
    // Resend lists neither address as suppressed: the bounce was not permanent
    emailsList.mockResolvedValue(page([sent(1, "bounced"), sent(2, "delivery_delayed")]));

    await checkCampaignDelivery(NOW);

    expect(statusOf("log1")).toBe("bounced");
    expect(statusOf("log2")).toBeUndefined();
    expect(recordSuppressions).toHaveBeenCalledWith([]);
  });

  it("excludes the address of a spam complaint, also when the email had been delivered first", async () => {
    campaignEmailLog.findMany.mockResolvedValue([log(1, "Angry@Example.com")]);
    emailsList.mockResolvedValue(page([sent(1, "complained")]));
    suppressionsList.mockResolvedValue(
      page([{ id: "s2", email: "later@example.com", origin: "complaint", source_id: "re_old", created_at: null }])
    );

    await checkCampaignDelivery(NOW);

    expect(statusOf("log1")).toBe("complained");
    expect(recordSuppressions.mock.calls[0][0]).toEqual([
      { email: "later@example.com", reason: "complaint", resendEmailId: "re_old", occurredAt: null },
      { email: "angry@example.com", reason: "complaint", resendEmailId: "re_1" },
    ]);
    // The delivered email Resend names as the source of the complaint
    expect(campaignEmailLog.updateMany).toHaveBeenCalledWith({
      where: { resendId: { in: ["re_old"] }, status: { in: ["sent", "delivered"] } },
      data: { status: "complained" },
    });
  });

  it("reads every page of the suppression list", async () => {
    campaignEmailLog.findMany.mockResolvedValue([]);
    suppressionsList
      .mockResolvedValueOnce(page([{ id: "s1", email: "a@example.com", origin: "bounce", source_id: null, created_at: null }], true))
      .mockResolvedValueOnce(page([{ id: "s2", email: "b@example.com", origin: "manual", source_id: null, created_at: null }]));

    await checkCampaignDelivery(NOW);

    expect(suppressionsList.mock.calls[1][0]).toEqual({ limit: 100, after: "s1" });
    expect(recordSuppressions.mock.calls[0][0].map((e: { email: string }) => e.email)).toEqual(["a@example.com", "b@example.com"]);
  });

  it("stops reading sent emails once it has passed the ones it waits for", async () => {
    campaignEmailLog.findMany.mockResolvedValue([log(1, "a@example.com"), log(2, "never-listed@example.com")]);
    emailsList
      .mockResolvedValueOnce(page([sent(1, "delivered")], true))
      .mockResolvedValueOnce(page([{ id: "re_old", last_event: "delivered", created_at: "2026-12-20 10:00:00.000+00" }], true));

    await checkCampaignDelivery(NOW);

    expect(emailsList).toHaveBeenCalledTimes(2);
    expect(emailsList.mock.calls[1][0]).toEqual({ limit: 100, after: "re_1" });
  });

  it("says the key can only send, and changes nothing", async () => {
    campaignEmailLog.findMany.mockResolvedValue([log(1, "a@example.com")]);
    suppressionsList.mockResolvedValue({
      data: null,
      error: { name: "restricted_api_key", statusCode: 401, message: "This API key is restricted to only send emails" },
    });

    const result = await checkCampaignDelivery(NOW);

    expect(result).toMatchObject({ ok: false, code: "restricted_key" });
    expect(result.ok === false && result.message).toContain("Full access");
    expect(campaignEmailLog.updateMany).not.toHaveBeenCalled();
    expect(recordSuppressions).not.toHaveBeenCalled();
  });

  it("changes nothing when Resend fails halfway", async () => {
    campaignEmailLog.findMany.mockResolvedValue([log(1, "a@example.com")]);
    suppressionsList.mockResolvedValue(
      page([{ id: "s1", email: "a@example.com", origin: "bounce", source_id: "re_1", created_at: null }])
    );
    emailsList.mockRejectedValue(new Error("fetch failed"));

    const result = await checkCampaignDelivery(NOW);

    expect(result).toMatchObject({ ok: false, code: "unavailable" });
    expect(result.ok === false && result.message).toContain("No emails were sent");
    expect(campaignEmailLog.updateMany).not.toHaveBeenCalled();
    expect(recordSuppressions).not.toHaveBeenCalled();
  });
});

describe("campaignDelivery", () => {
  it("counts the whole campaign and its last batch, one batch per UTC day", async () => {
    const lastBatchSentAt = new Date("2026-12-30T16:00:00Z");
    campaignEmailLog.groupBy
      .mockResolvedValueOnce([
        { campaignId: "c1", status: "delivered", _count: { _all: 150 } },
        { campaignId: "c1", status: "bounced", _count: { _all: 10 } },
      ])
      .mockResolvedValueOnce([
        { status: "delivered", _count: { _all: 72 } },
        { status: "bounced", _count: { _all: 8 } },
      ]);

    const delivery = (await campaignDelivery([{ id: "c1", lastBatchSentAt }])).get("c1")!;

    expect(delivery.total).toMatchObject({ delivered: 150, bounced: 10 });
    expect(delivery.lastBatch).toMatchObject({ delivered: 72, bounced: 8 });
    expect(campaignEmailLog.groupBy.mock.calls[1][0].where).toEqual({
      campaignId: "c1",
      sentAt: { gte: new Date("2026-12-30T00:00:00Z") },
    });
  });
});

describe("parseResendDate", () => {
  it("reads Resend's timestamps", () => {
    expect(parseResendDate("2026-10-07 08:12:03.412+00")).toEqual(new Date("2026-10-07T08:12:03.412Z"));
    expect(parseResendDate("2026-10-07T08:12:03.412Z")).toEqual(new Date("2026-10-07T08:12:03.412Z"));
    expect(parseResendDate("nonsense")).toBeNull();
    expect(parseResendDate(null)).toBeNull();
  });
});
