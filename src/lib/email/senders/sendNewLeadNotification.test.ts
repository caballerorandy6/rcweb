import { afterEach, describe, expect, it, vi } from "vitest";

const { send } = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send };
  },
}));
vi.mock("@react-email/components", () => ({ render: async () => "<p>lead</p>" }));
vi.mock("../templates/NewLeadNotificationEmail", () => ({ default: () => null }));
vi.mock("@/lib/reportError", () => ({ reportError: vi.fn() }));

import { sendNewLeadNotification } from "./sendNewLeadNotification";

afterEach(() => vi.resetAllMocks());

describe("sendNewLeadNotification", () => {
  it("sets the lead's address as Reply-To", async () => {
    send.mockResolvedValue({ error: null });

    await sendNewLeadNotification({ leadName: "Blog Subscriber", leadEmail: "ana@example.com", source: "blog_subscription" });

    expect(send.mock.calls[0][0].replyTo).toBe("ana@example.com");
  });

  it("sends without Reply-To when the lead left no address", async () => {
    send.mockResolvedValue({ error: null });

    const result = await sendNewLeadNotification({ leadName: "SMS lead", leadPhone: "+13465550100", source: "sms_opt_in" });

    expect(result.success).toBe(true);
    expect(send.mock.calls[0][0].replyTo).toBeUndefined();
  });
});
