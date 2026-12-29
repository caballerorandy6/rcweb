import { beforeEach, describe, expect, it, vi } from "vitest";

const { sendEmail, prisma, limit } = vi.hoisted(() => {
  process.env.TWILIO_AUTH_TOKEN = "test-token";
  process.env.TWILIO_FORWARD_TO_NUMBER = "+18325550100";
  process.env.TWILIO_PHONE_NUMBER = "+13463757534";
  return {
    sendEmail: vi.fn(),
    limit: vi.fn(),
    prisma: {
      contactPhone: { findMany: vi.fn(), updateMany: vi.fn() },
      contact: { update: vi.fn(), create: vi.fn() },
      smsLog: { create: vi.fn() },
    },
  };
});

vi.mock("@/lib/sendEmailWithQuota", () => ({ sendEmailWithQuota: sendEmail }));
vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("@/lib/rateLimit", () => ({ rateLimiters: { inboundSms: { limit } } }));
vi.mock("@/lib/email/senders/sendNewLeadNotification", () => ({
  sendNewLeadNotification: vi.fn().mockResolvedValue({ success: true }),
}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

import twilio from "twilio";
import { NextRequest } from "next/server";
import { POST as voice } from "./voice/route";
import { POST as dialed } from "./voice/dialed/route";
import { POST as recording } from "./voice/recording/route";
import { POST as transcription } from "./voice/transcription/route";
import { POST as sms } from "./sms/incoming/route";

const BASE = "https://www.rcweb.dev/api/twilio";

/** A request signed the way Twilio signs its webhooks */
function signed(path: string, params: Record<string, string>, { sign = true } = {}) {
  const url = BASE + path;
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (sign) headers["x-twilio-signature"] = twilio.getExpectedTwilioSignature("test-token", url, params);
  return new NextRequest(url, { method: "POST", headers, body: new URLSearchParams(params).toString() });
}

beforeEach(() => {
  vi.clearAllMocks();
  sendEmail.mockResolvedValue({ success: true });
  limit.mockResolvedValue({ success: true });
  prisma.contactPhone.findMany.mockResolvedValue([]);
});

describe("Twilio signature", () => {
  it("refuses every route without a valid signature", async () => {
    const params = { From: "+17135550123" };
    for (const [handler, path] of [
      [voice, "/voice"],
      [dialed, "/voice/dialed"],
      [recording, "/voice/recording"],
      [transcription, "/voice/transcription"],
      [sms, "/sms/incoming"],
    ] as const) {
      expect((await handler(signed(path, params, { sign: false }))).status).toBe(403);
    }
    // Signed for other parameters: tampered
    const tampered = signed("/sms/incoming", params);
    const forged = new NextRequest(tampered.url, {
      method: "POST",
      headers: tampered.headers,
      body: new URLSearchParams({ From: "+17135550199" }).toString(),
    });
    expect((await sms(forged)).status).toBe(403);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("malformed bodies", () => {
  it("answers 403, not 500, to a body that is not a form", async () => {
    for (const [handler, path] of [
      [voice, "/voice"],
      [dialed, "/voice/dialed"],
      [recording, "/voice/recording"],
      [transcription, "/voice/transcription"],
      [sms, "/sms/incoming"],
    ] as const) {
      for (const [type, body] of [
        ["application/json", '{"From":"+17135550123"}'],
        ["multipart/form-data; boundary=x", "--x\r\nbroken"],
      ]) {
        const request = new NextRequest(BASE + path, {
          method: "POST",
          headers: { "content-type": type, "x-twilio-signature": "bogus" },
          body,
        });
        expect((await handler(request)).status, `${path} ${type}`).toBe(403);
      }
    }
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("incoming call", () => {
  it("forwards the call to the personal number showing the business number", async () => {
    const xml = await (await voice(signed("/voice", { From: "+17135550123" }))).text();
    expect(xml).toContain('<Dial callerId="+13463757534" timeout="30" action="/api/twilio/voice/dialed">');
    expect(xml).toContain("<Number>+18325550100</Number>");
  });

  it("sends an unanswered call to voicemail, passing the caller to the recording callback", async () => {
    const xml = await (await dialed(signed("/voice/dialed", { DialCallStatus: "no-answer", From: "+17135550123" }))).text();
    expect(xml).toContain("<Record");
    expect(xml).toContain('recordingStatusCallback="/api/twilio/voice/recording?from=%2B17135550123"');
    expect(xml).toContain('transcribeCallback="/api/twilio/voice/transcription"');
  });

  it("also records when /voice redirected here without a dial (no forwarding number)", async () => {
    const xml = await (await dialed(signed("/voice/dialed", { From: "+17135550123" }))).text();
    expect(xml).toContain("<Record");
  });

  it("hangs up after an answered call", async () => {
    const xml = await (await dialed(signed("/voice/dialed", { DialCallStatus: "completed" }))).text();
    expect(xml).toContain("<Hangup/>");
    expect(xml).not.toContain("<Record");
  });

  it("says goodbye after the message is recorded", async () => {
    const xml = await (
      await dialed(signed("/voice/dialed", { RecordingUrl: "https://api.twilio.com/x/Recordings/RE1" }))
    ).text();
    expect(xml).toContain("Thank you for your message");
    expect(xml).toContain("<Hangup/>");
  });
});

describe("voicemail emails", () => {
  it("emails the admin the recording with everything escaped and the caller from the URL", async () => {
    const res = await recording(
      signed("/voice/recording?from=%2B17135550123", {
        RecordingStatus: "completed",
        RecordingSid: "RE1",
        RecordingUrl: "https://api.twilio.com/2010-04-01/Accounts/AC1/Recordings/RE1",
        RecordingDuration: "12",
        CallSid: "CA<script>",
      })
    );
    expect(res.status).toBe(200);
    const email = sendEmail.mock.calls[0][0];
    expect(email.subject).toBe("New voicemail from +17135550123");
    expect(email.html).toContain("CA&lt;script&gt;");
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("Recordings&#x2F;RE1.mp3");
  });

  it("does not link a recording URL outside Twilio", async () => {
    await recording(
      signed("/voice/recording", { RecordingStatus: "completed", RecordingUrl: "https://evil.example/x", From: "+1" })
    );
    expect(sendEmail.mock.calls[0][0].html).not.toContain("evil.example");
  });

  it("answers 500 when the email cannot go out, so the failure is visible", async () => {
    sendEmail.mockResolvedValue({ success: false, error: "Daily limit reached" });
    const res = await recording(signed("/voice/recording", { RecordingStatus: "completed", From: "+1" }));
    expect(res.status).toBe(500);
  });

  it("emails the transcription escaped", async () => {
    await transcription(
      signed("/voice/transcription", {
        TranscriptionStatus: "completed",
        TranscriptionText: 'Call me <a href="x">now</a>',
        From: "+17135550123",
      })
    );
    const html = sendEmail.mock.calls[0][0].html;
    expect(html).toContain("&lt;a href&#x3D;&quot;x&quot;&gt;now&lt;&#x2F;a&gt;");
    expect(html).not.toContain('<a href="x">');
  });

  it("sends nothing for a failed transcription", async () => {
    await transcription(signed("/voice/transcription", { TranscriptionStatus: "failed", From: "+1" }));
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("incoming SMS", () => {
  /** A saved phone as the lookup returns it */
  const saved = (name = "Ana") => ({ id: "p1", phone: "+17135550123", contactId: "c1", contact: { name } });

  it("stops the texts of a known number on 'Stop.', not its emails, and logs what was typed", async () => {
    prisma.contactPhone.findMany.mockResolvedValue([saved()]);
    const xml = await (await sms(signed("/sms/incoming", { From: "+17135550123", Body: "Stop.", MessageSid: "SM1" }))).text();
    expect(prisma.contactPhone.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: { in: ["p1"] }, smsConsent: { not: "stopped" } },
      data: { smsConsent: "stopped", smsConsentAt: expect.any(Date), smsConsentSource: "stop_sms" },
    });
    expect(prisma.contact.update).not.toHaveBeenCalled();
    expect(xml).toContain("You have been unsubscribed");
    expect(prisma.smsLog.create.mock.calls[0][0].data).toMatchObject({ message: "Stop.", command: "OPT_OUT" });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("gives a known number its SMS permission back on START, without touching its emails", async () => {
    prisma.contactPhone.findMany.mockResolvedValue([saved("SMS Unsubscribed 0123")]);
    await sms(signed("/sms/incoming", { From: "+17135550123", Body: "START" }));
    expect(prisma.contactPhone.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: { in: ["p1"] } },
      data: { smsConsent: "granted", smsConsentAt: expect.any(Date), smsConsentSource: "start_sms" },
    });
    expect(prisma.contact.update.mock.calls).toEqual([
      [{ where: { id: "c1" }, data: { name: "SMS Subscriber 0123" } }],
    ]);
  });

  it.each([
    ["START", "granted", "start_sms"],
    ["STOP", "stopped", "stop_sms"],
  ])("saves an unknown number that texts %s, with no email consent", async (Body, smsConsent, smsConsentSource) => {
    await sms(signed("/sms/incoming", { From: "+17135550123", Body }));
    const { data } = prisma.contact.create.mock.calls[0][0];
    expect(data).not.toHaveProperty("marketingConsent");
    expect(data.phones.create).toMatchObject({ phone: "+17135550123", smsConsent, smsConsentSource });
  });

  it("forwards a normal text to the admin and keeps its case in the log", async () => {
    prisma.contactPhone.findMany.mockResolvedValue([saved()]);
    await sms(signed("/sms/incoming", { From: "+17135550123", Body: "Hi, I need a <b>website</b>", MessageSid: "SM2" }));
    const email = sendEmail.mock.calls[0][0];
    expect(email.subject).toBe("New text from Ana (+17135550123)");
    expect(email.html).toContain("Hi, I need a &lt;b&gt;website&lt;&#x2F;b&gt;");
    expect(prisma.smsLog.create.mock.calls[0][0].data).toMatchObject({ message: "Hi, I need a <b>website</b>", command: null });
  });

  it("passes a YES on to the admin and changes no permission", async () => {
    prisma.contactPhone.findMany.mockResolvedValue([saved()]);
    const xml = await (await sms(signed("/sms/incoming", { From: "+17135550123", Body: "YES" }))).text();
    expect(sendEmail.mock.calls[0][0].subject).toBe("New text from Ana (+17135550123)");
    expect(xml).toContain("Thanks for your message");
    expect(xml).not.toContain("You are now subscribed");
    expect(prisma.contactPhone.updateMany).not.toHaveBeenCalled();
    expect(prisma.contact.create).not.toHaveBeenCalled();
    expect(prisma.smsLog.create.mock.calls[0][0].data).toMatchObject({ message: "YES", command: null });
  });

  it("stops forwarding a number that texts in a loop", async () => {
    limit.mockResolvedValue({ success: false });
    const xml = await (await sms(signed("/sms/incoming", { From: "+17135550123", Body: "spam" }))).text();
    expect(sendEmail).not.toHaveBeenCalled();
    expect(xml).toContain("Thanks for your message");
  });
});
