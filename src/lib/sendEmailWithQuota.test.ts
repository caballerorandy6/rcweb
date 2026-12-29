import { beforeEach, describe, expect, it, vi } from "vitest";

const { send, checkAndReserveEmailQuota, releaseEmailQuota } = vi.hoisted(() => ({
  send: vi.fn(),
  checkAndReserveEmailQuota: vi.fn(),
  releaseEmailQuota: vi.fn(),
}));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send };
  },
}));
vi.mock("./emailQuota", () => ({ checkAndReserveEmailQuota, releaseEmailQuota }));

import { sendEmailWithQuota } from "./sendEmailWithQuota";

const EMAIL = {
  from: "RC Web Solutions <no-reply@rcweb.dev>",
  to: "ana@example.com",
  subject: "Hello",
  html: "<p>Hello</p>",
  replyTo: "inbox@example.com",
};

beforeEach(() => {
  vi.clearAllMocks();
  checkAndReserveEmailQuota.mockResolvedValue({ canSend: true, reserved: 1 });
  send.mockResolvedValue({ data: { id: "re_1" }, error: null });
});

describe("sendEmailWithQuota", () => {
  it("hands the Reply-To to Resend with the rest of the email", async () => {
    expect(await sendEmailWithQuota(EMAIL)).toEqual({ success: true });
    expect(send).toHaveBeenCalledWith(EMAIL);
  });

  it("sends nothing when the day's quota is gone", async () => {
    checkAndReserveEmailQuota.mockResolvedValue({ canSend: false, reserved: 0, message: "Daily limit reached." });
    expect(await sendEmailWithQuota(EMAIL)).toEqual({ success: false, error: "Daily limit reached." });
    expect(send).not.toHaveBeenCalled();
  });

  it("gives the reserved email back when Resend refuses it", async () => {
    send.mockResolvedValue({ data: null, error: { message: "Invalid address" } });
    expect(await sendEmailWithQuota(EMAIL)).toEqual({ success: false, error: "Invalid address" });
    expect(releaseEmailQuota).toHaveBeenCalledWith(1);
  });
});
