import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { fakeDatabase, fakeResend } from "./testing/fakeServices";

// The whole path of the daily batch (cron route, claim, quota, recipients,
// bounces, notices) with only the database, Resend and the session replaced.
const services = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof fakeDatabase>,
  resend: null as unknown as ReturnType<typeof fakeResend>,
  requireAdmin: vi.fn(),
  reportError: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: new Proxy({}, { get: (_, key) => services.db[key as keyof typeof services.db] }),
}));
vi.mock("resend", () => ({
  Resend: class {
    get batch() {
      return services.resend.client.batch;
    }
    get emails() {
      return services.resend.client.emails;
    }
    get suppressions() {
      return services.resend.client.suppressions;
    }
  },
}));
vi.mock("@/lib/authGuard", () => ({ requireAdmin: services.requireAdmin }));
vi.mock("@/lib/reportError", () => ({ reportError: services.reportError }));

import { GET } from "@/app/api/cron/campaigns/route";
import {
  continueBatchCampaign,
  createAndSendBatchCampaign,
  getAllCampaigns,
  pauseCampaignAction,
  refreshCampaignDeliveryAction,
  resumeCampaignAction,
  setSendDespiteBouncesAction,
} from "@/actions/campaigns/sendBatchNewsletterAction";
import { fakeDatabase as makeDatabase, fakeResend as makeResend } from "./testing/fakeServices";

const SUBJECT = "News";
const BODY = "<html><body><p>Hello</p></body></html>";
const ID = "3f2b8c1e-7a4d-4e9b-9c1a-5d6e7f8a9b0c";
const OTHER = "8d1f6a2b-3c4e-4f5a-8b6c-7d8e9f0a1b2c";
const DAY_1 = "2026-12-30T16:20:00Z";
/** Day 1 is December 30, 2026 */
const day = (n: number, time = "16:05:00") =>
  vi.setSystemTime(Date.parse(`2026-12-30T${time}Z`) + (n - 1) * 24 * 60 * 60 * 1000);

const cron = (authorization: string | null = "Bearer cron-secret") =>
  GET(new Request("http://localhost/api/cron/campaigns", { headers: authorization ? { authorization } : {} }));

const addContacts = (count: number, prefix = "c", data: Record<string, unknown> = {}) => {
  for (let i = 1; i <= count; i++) {
    const email = `${prefix}${i}@example.com`;
    services.db.contact.add({ name: `${prefix}${i}`, emails: [{ id: `e-${email}`, email }], ...data });
  }
};
/** A campaign whose first batch went to c1…cN on day 1 */
const addCampaign = (sentTo: number, data: Record<string, unknown> = {}, bounced = 0) => {
  const campaign = {
    id: ID,
    name: SUBJECT,
    subject: SUBJECT,
    htmlContent: BODY,
    createdAt: new Date(DAY_1),
    status: "in_progress",
    autoSend: true,
    emailsSent: sentTo,
    lastBatchSentAt: sentTo > 0 ? new Date(DAY_1) : null,
    ...data,
  };
  services.db.emailCampaign.add(campaign);
  for (let i = 1; i <= sentTo; i++) {
    services.db.campaignEmailLog.add({
      campaignId: campaign.id,
      emailAddress: `c${i}@example.com`,
      status: i <= bounced ? "bounced" : "delivered",
      sentAt: new Date(DAY_1),
    });
  }
};
const campaign = (id = ID) => services.db.emailCampaign.rows.find((row) => row.id === id)!;
const sentTo = (subject?: string) => services.resend.state.recipients(subject);
const noRepeats = (list: string[]) => expect(new Set(list).size).toBe(list.length);
const card = async (id = ID) => (await getAllCampaigns()).campaigns.find((row) => row.id === id)!;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"], shouldAdvanceTime: true, advanceTimeDelta: 500 });
  vi.stubEnv("CRON_SECRET", "cron-secret");
  vi.stubEnv("AUTH_SECRET", "test-secret");
  services.requireAdmin.mockResolvedValue({ authorized: true, userId: "admin" });
  services.db = makeDatabase();
  services.resend = makeResend();
  day(2);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("who can start a batch", () => {
  it.each([null, "Bearer wrong", "cron-secret"])("refuses the cron route with authorization %s", async (header) => {
    addContacts(100);
    addCampaign(80);
    expect((await cron(header)).status).toBe(401);
    expect(sentTo()).toEqual([]);
    expect(campaign().lastBatchSentAt).toEqual(new Date(DAY_1));
  });

  it("refuses every request while CRON_SECRET is not set", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await cron("Bearer ")).status).toBe(401);
  });

  it("refuses the panel's actions without an admin session", async () => {
    addContacts(100);
    addCampaign(80);
    services.requireAdmin.mockResolvedValue({ authorized: false, error: "Unauthorized" });
    const answers = [
      await createAndSendBatchCampaign("Other", BODY),
      await continueBatchCampaign(ID),
      await pauseCampaignAction(ID),
      await resumeCampaignAction(ID, { confirmHighBounceRate: true }),
      await setSendDespiteBouncesAction(ID, true),
    ];
    expect(answers.map(({ message }) => message)).toEqual(Array(5).fill("Unauthorized"));
    expect(sentTo()).toEqual([]);
    expect(campaign()).toMatchObject({ autoSend: true, sendDespiteBounces: false });
  });
});

describe("the daily batch", () => {
  it("goes on by itself from creation to the end, 80 a day, once per person", async () => {
    addContacts(200);
    vi.setSystemTime(new Date(DAY_1));
    expect((await createAndSendBatchCampaign(SUBJECT, BODY)).success).toBe(true);
    expect(sentTo()).toHaveLength(80);
    const [{ id }] = services.db.emailCampaign.rows as { id: string }[];

    day(2);
    expect(await (await cron()).json()).toMatchObject({ ok: true, campaigns: [{ id, result: "sent", sent: 80 }] });
    expect(sentTo()).toHaveLength(160);
    expect(services.resend.state.single).toEqual([]);

    day(3);
    await cron();
    expect(sentTo()).toHaveLength(200);
    noRepeats(sentTo());
    expect(campaign(id)).toMatchObject({ status: "completed", autoSend: false, emailsSent: 200, totalEmails: 200 });
    expect(services.resend.state.single.map(({ subject }) => subject)).toEqual([`Campaign completed - ${SUBJECT}`]);

    // Whoever joins later does not get it, and the notice is not repeated
    addContacts(5, "late");
    day(4);
    await cron();
    expect(sentTo()).toHaveLength(200);
    expect(services.resend.state.single).toHaveLength(1);
  });

  it("sends one batch when the cron runs twice, at once or later the same day", async () => {
    addContacts(300);
    addCampaign(80);
    await Promise.all([cron(), cron()]);
    expect(sentTo()).toHaveLength(80);
    day(2, "16:50:00");
    await cron();
    // 7 pm in Houston: the UTC day has changed, the day in Houston has not
    day(3, "01:00:00");
    await cron();
    expect(sentTo()).toHaveLength(80);
    noRepeats(sentTo());
  });

  it("sends one batch when the cron and the button coincide", async () => {
    addContacts(300);
    addCampaign(80);
    await Promise.all([cron(), continueBatchCampaign(ID), cron()]);
    expect(sentTo()).toHaveLength(80);
    expect((await continueBatchCampaign(ID)).success).toBe(false);
    expect(sentTo()).toHaveLength(80);
  });

  it("sends each copy with its own unsubscribe link and the reply address", async () => {
    addContacts(81);
    addCampaign(80);
    await cron();
    const [email] = services.resend.state.accepted;
    expect(email).toMatchObject({ to: "c81@example.com", from: "RC Web Solutions <no-reply@rcweb.dev>", replyTo: "contactus@rcweb.dev" });
    expect(email.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(email.html).toContain("/unsubscribe?");
  });

  it("writes to a contact who joins with marketing emails on, never to one without", async () => {
    addContacts(85);
    addCampaign(80);
    expect(await card()).toMatchObject({ emailsSent: 80, totalEmails: 85 });
    addContacts(1, "joined");
    addContacts(1, "nobox", { marketingConsent: false });
    expect(await card()).toMatchObject({ emailsSent: 80, totalEmails: 86 });
    await cron();
    expect(sentTo()).toContain("joined1@example.com");
    expect(sentTo()).not.toContain("nobox1@example.com");
    expect(sentTo()).toHaveLength(6);
  });

  it("leaves out who unsubscribes, bounces or reports spam in the meantime", async () => {
    addContacts(200);
    vi.setSystemTime(new Date(DAY_1));
    await createAndSendBatchCampaign(SUBJECT, BODY);
    const id = campaign(services.db.emailCampaign.rows[0].id as string).id as string;
    services.db.contact.rows.find(({ name }) => name === "c100")!.marketingConsent = false;
    // c2 reports spam and has a second address that is still waiting
    (services.db.contact.rows[1].emails as unknown[]).push({ id: "e2b", email: "c2b@example.com" });
    services.resend.state.end("c1@example.com", "bounced");
    services.resend.state.end("c2@example.com", "complained");

    day(2);
    await cron();
    day(3);
    await cron();

    expect(sentTo()).toHaveLength(199);
    expect(sentTo()).not.toContain("c100@example.com");
    expect(sentTo()).not.toContain("c2b@example.com");
    expect(services.db.contact.rows[1].marketingConsent).toBe(false);
    expect(campaign(id)).toMatchObject({ status: "completed", emailsSent: 199, totalEmails: 199 });
  });
});

describe("when a batch cannot go out", () => {
  it("sends nothing, records it and tries the next day when Resend is down", async () => {
    addContacts(100);
    addCampaign(80);
    services.resend.state.down = true;
    expect((await cron()).status).toBe(502);
    expect(sentTo()).toEqual([]);
    expect(services.reportError).toHaveBeenCalledTimes(1);
    expect(campaign()).toMatchObject({ autoSend: true, status: "in_progress", lastBatchSentAt: new Date(DAY_1) });
    expect(campaign().skipReason).toContain("Bounces could not be checked in Resend");

    services.resend.state.down = false;
    day(3);
    await cron();
    expect(sentTo()).toHaveLength(20);
    expect(campaign().skipReason).toBeNull();
  });

  it("waits when the day's campaign emails are used up, and leaves the reserve alone", async () => {
    addContacts(100);
    addCampaign(80);
    const quota: Record<string, unknown> = services.db.dailyEmailQuota.add({ date: new Date("2026-12-31T00:00:00Z"), emailsSent: 80 });
    expect((await cron()).status).toBe(200);
    expect(sentTo()).toEqual([]);
    expect(quota.emailsSent).toBe(80);
    expect(campaign()).toMatchObject({ status: "in_progress", lastBatchSentAt: new Date(DAY_1) });
    expect(campaign().skipReason).toContain("Daily campaign limit reached");
  });

  it("sends only what the day still allows", async () => {
    addContacts(200);
    addCampaign(80);
    const quota: Record<string, unknown> = services.db.dailyEmailQuota.add({ date: new Date("2026-12-31T00:00:00Z"), emailsSent: 70 });
    await cron();
    expect(sentTo()).toHaveLength(10);
    expect(quota.emailsSent).toBe(80);
  });

  it("gives the batch and the quota back when Resend refuses it", async () => {
    addContacts(100);
    addCampaign(80);
    services.resend.state.batch = "refused";
    expect((await cron()).status).toBe(502);
    expect(services.db.dailyEmailQuota.rows[0].emailsSent).toBe(0);
    expect(services.db.campaignEmailLog.rows).toHaveLength(80);
    expect(campaign()).toMatchObject({ status: "in_progress", autoSend: true, lastBatchSentAt: new Date(DAY_1) });
  });
});

describe("a batch that dies halfway", () => {
  it("never repeats its addresses, not even after the batches that follow", async () => {
    addContacts(400);
    // Day 1: 80 were handed to Resend and the request died before saving
    addCampaign(0, { status: "sending", lastBatchSentAt: new Date(DAY_1) });
    for (let i = 1; i <= 80; i++) {
      services.db.campaignEmailLog.add({ campaignId: ID, emailAddress: `c${i}@example.com`, status: "pending", sentAt: new Date(DAY_1) });
    }
    await cron();
    day(3);
    await cron();
    expect(sentTo()).toHaveLength(160);
    noRepeats(sentTo());
    for (let i = 1; i <= 80; i++) expect(sentTo()).not.toContain(`c${i}@example.com`);
    expect(campaign().emailsSent).toBe(240);
  });

  it("asks again with the same key when the answer is lost, so nobody gets two", async () => {
    addContacts(100);
    addCampaign(80);
    services.resend.state.batch = "lost once";
    await cron();
    expect(new Set(services.resend.state.keys).size).toBe(1);
    expect(services.resend.state.keys).toHaveLength(2);
    expect(sentTo()).toHaveLength(20);
    expect(services.db.campaignEmailLog.rows.filter(({ status }) => status === "sent")).toHaveLength(20);
  });

  it("takes a batch with no answer at all as sent", async () => {
    addContacts(200);
    addCampaign(80);
    services.resend.state.batch = "lost";
    await cron();
    expect(services.reportError).toHaveBeenCalledTimes(1);
    services.resend.state.batch = "ok";
    day(3);
    await cron();
    expect(sentTo()).toHaveLength(120);
    noRepeats(sentTo());
  });

  it("does not send twice when the results cannot be saved", async () => {
    addContacts(200);
    addCampaign(80);
    const save = vi.spyOn(services.db, "$transaction").mockRejectedValueOnce(new Error("database down"));
    await cron();
    save.mockRestore();
    day(3);
    await cron();
    expect(sentTo()).toHaveLength(120);
    noRepeats(sentTo());
  });
});

describe("pause and resume", () => {
  it("keeps the cron and the button from sending until it is resumed", async () => {
    addContacts(100);
    addCampaign(80);
    expect((await pauseCampaignAction(ID)).success).toBe(true);
    expect(await card()).toMatchObject({ autoSend: false, pauseReason: "manual", emailsSent: 80, totalEmails: 100 });
    await cron();
    expect((await continueBatchCampaign(ID)).message).toContain("paused");
    expect(sentTo()).toEqual([]);

    expect((await resumeCampaignAction(ID)).success).toBe(true);
    expect(sentTo()).toEqual([]);
    day(3);
    await cron();
    expect(sentTo()).toHaveLength(20);
  });

  it("does not resume a campaign that ended", async () => {
    addContacts(100);
    addCampaign(100, { status: "completed", autoSend: false });
    expect((await resumeCampaignAction(ID)).success).toBe(false);
    await cron();
    expect(sentTo()).toEqual([]);
  });
});

describe("too many bounces", () => {
  it("pauses the campaign and tells the admin once, whatever the cron does afterwards", async () => {
    addContacts(200);
    addCampaign(80, {}, 8);
    await Promise.all([cron(), cron()]);
    day(3);
    await cron();
    expect(sentTo()).toEqual([]);
    expect(campaign()).toMatchObject({ autoSend: false, pauseReason: "bounces", status: "in_progress" });
    expect(services.resend.state.single).toHaveLength(1);
    const [notice] = services.resend.state.single;
    expect(notice.subject).toBe(`Campaign paused, too many bounces - ${SUBJECT}`);
    expect(notice.html).toContain("8 of 80 emails bounced (10%; the limit is 5%)");
    expect(notice.html).toContain("<strong>Still to send:</strong> 120");
  });

  it("tries the notice again the next day if it could not be sent", async () => {
    addContacts(200);
    addCampaign(80, {}, 8);
    services.resend.state.noticesFail = true;
    await cron();
    services.resend.state.noticesFail = false;
    day(3);
    await cron();
    day(4);
    await cron();
    expect(services.resend.state.single).toHaveLength(1);
  });

  it("goes on at exactly 5%", async () => {
    addContacts(100);
    addCampaign(80, {}, 4);
    await cron();
    expect(sentTo()).toHaveLength(20);
  });

  it("needs an explicit yes to resume, and the yes keeps it going until it ends", async () => {
    addContacts(400);
    addCampaign(80, {}, 8);
    await cron();
    const asked = await resumeCampaignAction(ID);
    expect(asked).toMatchObject({ success: false, needsBounceConfirmation: true });
    expect(asked.message).toContain("8 of the 80 emails in the last batch bounced (10%; the limit is 5%)");
    expect(campaign()).toMatchObject({ autoSend: false, sendDespiteBounces: false });

    expect((await resumeCampaignAction(ID, { confirmHighBounceRate: true })).success).toBe(true);
    expect(campaign()).toMatchObject({ autoSend: true, sendDespiteBounces: true });

    // Every batch bounces over the limit: 80 a day, to the last contact
    for (const [n, total] of [[3, 80], [4, 160], [5, 240], [6, 320]]) {
      day(n);
      await cron();
      expect(sentTo()).toHaveLength(total);
      for (const to of sentTo().slice(-20)) services.resend.state.end(to, "bounced");
    }
    noRepeats(sentTo());
    expect(campaign()).toMatchObject({ status: "completed", emailsSent: 400 });
    expect(services.resend.state.single.map(({ subject }) => subject)).toEqual([
      `Campaign paused, too many bounces - ${SUBJECT}`,
      `Campaign completed - ${SUBJECT}`,
    ]);
  });

  it("does not pause a campaign told to keep sending, and pauses it again once that is turned off", async () => {
    addContacts(400);
    addCampaign(80, {}, 8);
    expect((await setSendDespiteBouncesAction(ID, true)).success).toBe(true);
    expect(await card()).toMatchObject({ sendDespiteBounces: true, bouncesOverLimit: false });
    await cron();
    expect(sentTo()).toHaveLength(80);

    for (const to of sentTo().slice(0, 8)) services.resend.state.end(to, "bounced");
    expect((await setSendDespiteBouncesAction(ID, false)).success).toBe(true);
    day(3);
    await cron();
    expect(sentTo()).toHaveLength(80);
    expect(campaign()).toMatchObject({ autoSend: false, pauseReason: "bounces" });
  });

  it("still obeys the admin's pause and Resend's answer when told to keep sending", async () => {
    addContacts(400);
    addCampaign(80, { sendDespiteBounces: true }, 8);
    await pauseCampaignAction(ID);
    await cron();
    expect(sentTo()).toEqual([]);

    // Already decided: no question this time
    expect((await resumeCampaignAction(ID)).success).toBe(true);
    services.resend.state.down = true;
    expect((await cron()).status).toBe(502);
    expect(sentTo()).toEqual([]);
  });

  it("does not change a campaign that ended, nor take anything but yes or no", async () => {
    addCampaign(80, { status: "completed", autoSend: false });
    expect((await setSendDespiteBouncesAction(ID, true)).success).toBe(false);
    expect((await setSendDespiteBouncesAction("nope", true)).success).toBe(false);
    expect((await setSendDespiteBouncesAction(ID, "yes" as unknown as boolean)).success).toBe(false);
    expect(campaign().sendDespiteBounces).toBe(false);
  });

  it("stays paused when Resend cannot say how the last batch ended", async () => {
    addContacts(200);
    addCampaign(80, { autoSend: false });
    services.resend.state.down = true;
    expect((await resumeCampaignAction(ID, { confirmHighBounceRate: true })).message).toContain("The campaign is still paused.");
    expect(campaign().autoSend).toBe(false);
  });
});

describe("contacts whose address bounced", () => {
  const consent = (name: string) => services.db.contact.rows.find((row) => row.name === name)!.marketingConsent;
  const addAddress = (name: string, email: string) =>
    (services.db.contact.rows.find((row) => row.name === name)!.emails as unknown[]).push({ id: `e-${email}`, email });

  it("turns marketing emails off when the only address bounced, and keeps them when another one works", async () => {
    addContacts(200);
    addAddress("c2", "C2-work@example.com");
    addCampaign(0, { sendDespiteBounces: true });
    await cron();
    services.resend.state.end("c1@example.com", "bounced");
    services.resend.state.end("c2@example.com", "bounced");
    day(3);
    await cron();
    expect(consent("c1")).toBe(false);
    expect(consent("c2")).toBe(true);
    expect(consent("c3")).toBe(true);
    expect((await card()).emailsSent).toBe(160);

    // The second address dies too
    services.resend.state.end("C2-work@example.com", "bounced");
    expect((await refreshCampaignDeliveryAction()).message).toContain("1 contact switched to Email No");
    expect(consent("c2")).toBe(false);
  });

  it("also covers the bounces saved before, whatever capitals the contact has", async () => {
    services.db.contact.add({ name: "old", emails: [{ id: "e1", email: "Old@Example.com" }] });
    services.db.contact.add({ name: "blocked", emails: [{ id: "e2", email: "blocked@example.com" }] });
    services.db.emailSuppression.add({ email: "old@example.com", reason: "bounce" });
    services.db.emailSuppression.add({ email: "blocked@example.com", reason: "manual" });
    await refreshCampaignDeliveryAction();
    expect(consent("old")).toBe(false);
    expect(consent("blocked")).toBe(true);
    expect((await refreshCampaignDeliveryAction()).message).toBe("Delivery results are up to date.");
  });

  it("leaves the contact alone after a temporary bounce", async () => {
    addContacts(100);
    addCampaign(80);
    await cron();
    // Resend does not put the address on its suppression list
    services.resend.state.accepted[0].last_event = "bounced";
    services.resend.state.accepted[1].last_event = "delivery_delayed";
    await refreshCampaignDeliveryAction();
    expect(services.db.contact.rows.every(({ marketingConsent }) => marketingConsent === true)).toBe(true);
  });
});

describe("campaigns from before the automatic batches", () => {
  // The migration adds the columns with their defaults and touches no row
  const FROM_BEFORE = { autoSend: undefined };
  const addOld = (status: string, bounced = 0) => {
    addCampaign(80, { ...FROM_BEFORE, status }, bounced);
    campaign().autoSend = false;
  };

  it("shows the one in progress as paused by its bounces and does not send it", async () => {
    addContacts(435);
    addOld("in_progress", 8);
    await cron();
    expect(sentTo()).toEqual([]);
    expect(services.resend.state.single).toEqual([]);
    expect(await card()).toMatchObject({ autoSend: false, bouncesOverLimit: true, status: "in_progress", emailsSent: 80 });

    // Only the admin's yes starts it, and nobody of the first batch repeats
    expect((await resumeCampaignAction(ID)).needsBounceConfirmation).toBe(true);
    await resumeCampaignAction(ID, { confirmHighBounceRate: true });
    await cron();
    expect(sentTo()).toHaveLength(80);
    for (let i = 1; i <= 80; i++) expect(sentTo()).not.toContain(`c${i}@example.com`);
    expect(services.db.campaignEmailLog.rows.slice(0, 80).every(({ sentAt }) => +(sentAt as Date) === +new Date(DAY_1))).toBe(true);
  });

  it.each(["pending", "sending", "failed", "completed", "in_progress"])("never wakes up an old %s campaign", async (status) => {
    addContacts(200);
    addOld(status);
    await cron();
    expect(sentTo()).toEqual([]);
    expect(campaign().status).toBe(status);
  });
});

describe("several active campaigns", () => {
  it("serves the oldest first and shares the 80 emails of the day", async () => {
    addContacts(130);
    addCampaign(0, { id: OTHER, subject: "Newer", createdAt: new Date("2026-12-30T18:00:00Z"), lastBatchSentAt: null });
    addCampaign(80);
    await cron();
    expect(sentTo(SUBJECT)).toHaveLength(50);
    expect(sentTo("Newer")).toHaveLength(30);
    expect(campaign().status).toBe("completed");

    day(3);
    await cron();
    expect(sentTo("Newer")).toHaveLength(110);
    noRepeats(sentTo("Newer"));
  });

  it("goes on with the next one when the oldest is stopped by its bounces", async () => {
    addContacts(130);
    addCampaign(80, {}, 8);
    addCampaign(0, { id: OTHER, subject: "Newer", createdAt: new Date("2026-12-30T18:00:00Z"), lastBatchSentAt: null });
    await cron();
    expect(sentTo(SUBJECT)).toEqual([]);
    expect(sentTo("Newer").length).toBeGreaterThan(0);
  });
});
