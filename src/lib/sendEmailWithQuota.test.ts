import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { send, countEmails, releaseEmailQuota, reportError } = vi.hoisted(() => ({
  send: vi.fn(),
  countEmails: vi.fn(),
  releaseEmailQuota: vi.fn(),
  reportError: vi.fn(),
}));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send };
  },
}));
vi.mock("./emailQuota", () => ({ countEmails, releaseEmailQuota }));
vi.mock("@/lib/reportError", () => ({ reportError }));

import { Resend } from "resend";
import { sendCountedEmail, sendEmailWithQuota } from "./sendEmailWithQuota";

const EMAIL = {
  from: "RC Web Solutions <no-reply@rcweb.dev>",
  to: "ana@example.com",
  subject: "Hello",
  html: "<p>Hello</p>",
  replyTo: "inbox@example.com",
};

beforeEach(() => {
  vi.resetAllMocks();
  send.mockResolvedValue({ data: { id: "re_1" }, error: null });
});

describe("sendEmailWithQuota", () => {
  it("counts the email before handing it to Resend whole", async () => {
    expect(await sendEmailWithQuota(EMAIL)).toEqual({ success: true });

    expect(send).toHaveBeenCalledExactlyOnceWith(EMAIL);
    expect(countEmails).toHaveBeenCalledExactlyOnceWith(1);
    expect(countEmails.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0]);
    expect(releaseEmailQuota).not.toHaveBeenCalled();
  });

  it("sends the email when the counter cannot be reached, and says so in Sentry", async () => {
    countEmails.mockRejectedValue(new Error("database down"));

    expect(await sendEmailWithQuota(EMAIL)).toEqual({ success: true });
    expect(send).toHaveBeenCalledOnce();
    expect(reportError).toHaveBeenCalledOnce();
  });

  it("gives the email back when Resend refuses it", async () => {
    send.mockResolvedValue({ data: null, error: { message: "Invalid address", statusCode: 422 } });

    expect(await sendEmailWithQuota(EMAIL)).toEqual({ success: false, error: "Invalid address" });
    expect(releaseEmailQuota).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("does not give back an email it never managed to count", async () => {
    countEmails.mockRejectedValue(new Error("database down"));
    send.mockResolvedValue({ data: null, error: { message: "Invalid address", statusCode: 422 } });

    await sendEmailWithQuota(EMAIL);

    expect(releaseEmailQuota).not.toHaveBeenCalled();
  });

  it("keeps counting an email that may have left: no answer, or an error on Resend's side", async () => {
    send.mockResolvedValueOnce({ data: null, error: { message: "Unable to fetch data", statusCode: null } });
    send.mockResolvedValueOnce({ data: null, error: { message: "Internal error", statusCode: 500 } });
    send.mockRejectedValueOnce(new Error("socket hang up"));

    for (const error of ["Unable to fetch data", "Internal error", "socket hang up"]) {
      expect(await sendEmailWithQuota(EMAIL)).toEqual({ success: false, error });
    }
    expect(countEmails).toHaveBeenCalledTimes(3);
    expect(releaseEmailQuota).not.toHaveBeenCalled();
  });

  it("answers with Resend's refusal even when the counter fails to give it back", async () => {
    send.mockResolvedValue({ data: null, error: { message: "Invalid address", statusCode: 422 } });
    releaseEmailQuota.mockRejectedValue(new Error("database down"));

    expect(await sendEmailWithQuota(EMAIL)).toEqual({ success: false, error: "Invalid address" });
  });
});

describe("sendCountedEmail", () => {
  it("counts one email per recipient, like Resend", async () => {
    await sendCountedEmail(new Resend("re_test"), { ...EMAIL, to: ["a@example.com", "b@example.com"], bcc: "c@example.com" });

    expect(countEmails).toHaveBeenCalledWith(3);
  });

  it("is the only place that hands single emails to Resend", () => {
    const src = path.join(process.cwd(), "src");
    const offenders = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.|^generated|testing/.test(file))
      .filter((file) => /emails\.send\(/.test(readFileSync(path.join(src, file), "utf8")));

    expect(offenders).toEqual(["lib/sendEmailWithQuota.ts"]);
  });
});
