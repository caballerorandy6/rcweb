import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { findMany, update, create, notify, checkActionRateLimit, checkFormStartToken } = vi.hoisted(() => ({
  findMany: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  notify: vi.fn(),
  checkActionRateLimit: vi.fn(),
  checkFormStartToken: vi.fn(),
}));

vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/prisma", () => ({ prisma: { contactEmail: { findMany }, contact: { update, create } } }));
vi.mock("@/lib/rateLimit", () => ({ checkActionRateLimit, rateLimiters: { contact: {} } }));
vi.mock("@/lib/email/senders/sendNewLeadNotification", () => ({ sendNewLeadNotification: notify }));
vi.mock("@/lib/formTimer", () => ({ checkFormStartToken }));

import { subscribeToBlogAction } from "./subscribeToBlogAction";

const subscribed = { success: true, message: "blog.subscribed" };
const TOKEN = "signed-start-time";

const row = (id: string, marketingConsent: boolean, email = "ana@example.com") => ({
  id: `e-${id}`,
  email,
  contactId: id,
  contact: { id, marketingConsent },
});

/** A person: empty honeypot and a start time the server accepts */
const subscribe = (email: string) => subscribeToBlogAction({ email }, TOKEN, "");

beforeEach(() => {
  checkActionRateLimit.mockResolvedValue({ success: true });
  checkFormStartToken.mockReturnValue("ok");
  notify.mockResolvedValue({ success: true });
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("subscribeToBlogAction", () => {
  it("stops a caller over the rate limit", async () => {
    checkActionRateLimit.mockResolvedValue({ success: false });

    expect(await subscribe("ana@example.com")).toEqual({ success: false, message: "blog.tooMany" });
    expect(findMany).not.toHaveBeenCalled();
  });

  describe("bots", () => {
    const nothingHappened = () => {
      expect(findMany).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    };

    it("answers 'subscribed' to a filled honeypot and saves nothing", async () => {
      expect(await subscribeToBlogAction({ email: "bot@example.com" }, TOKEN, "http://spam.example")).toEqual(subscribed);
      nothingHappened();
    });

    it("answers 'subscribed' to a missing or forged start time and saves nothing", async () => {
      checkFormStartToken.mockReturnValue("invalid");

      expect(await subscribeToBlogAction({ email: "bot@example.com" })).toEqual(subscribed);
      expect(checkFormStartToken).toHaveBeenCalledWith(undefined);
      nothingHappened();
    });

    it("asks a submission sent too quickly to try again and saves nothing", async () => {
      checkFormStartToken.mockReturnValue("tooFast");

      expect(await subscribe("ana@example.com")).toEqual({ success: false, message: "blog.tooFast" });
      expect(checkFormStartToken).toHaveBeenCalledWith(TOKEN);
      nothingHappened();
    });
  });

  it("adds a new address and tells the admin", async () => {
    findMany.mockResolvedValueOnce([]);

    expect(await subscribe("Ana@Example.com")).toEqual(subscribed);
    expect(create.mock.calls[0][0].data.emails).toEqual({ create: { email: "ana@example.com" } });
    expect(create.mock.calls[0][0].data.marketingConsent).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0].source).toBe("blog_subscription");
  });

  it("answers the same for an address already on the list, changing nothing", async () => {
    findMany.mockResolvedValueOnce([row("c1", true)]);

    expect(await subscribe("ana@example.com")).toEqual(subscribed);
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("never turns the consent back on for a known contact: the admin is told instead", async () => {
    findMany.mockResolvedValueOnce([row("c1", false)]);

    // Same answer as a new sign-up: the form does not tell who unsubscribed
    expect(await subscribe("ana@example.com")).toEqual(subscribed);
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({
      leadEmail: "ana@example.com",
      source: "blog_resubscribe_request",
    });
  });

  it("still answers 'subscribed' when that notice to the admin fails", async () => {
    findMany.mockResolvedValueOnce([row("c1", false)]);
    notify.mockRejectedValue(new Error("Resend is down"));

    expect(await subscribe("ana@example.com")).toEqual(subscribed);
    expect(update).not.toHaveBeenCalled();
  });

  it("finds a mailbox saved with capitals instead of creating a second contact", async () => {
    findMany.mockResolvedValueOnce([row("c1", false, "Ana@Example.com")]);

    expect(await subscribe("ana@example.com")).toEqual(subscribed);
    expect(findMany.mock.calls[0][0].where).toEqual({
      OR: [{ email: { equals: "ana@example.com", mode: "insensitive" } }],
    });
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("treats a mailbox saved twice as subscribed when either copy has consent", async () => {
    findMany.mockResolvedValueOnce([row("c1", false, "Ana@Example.com"), row("c2", true)]);

    expect(await subscribe("ana@example.com")).toEqual(subscribed);
    expect(update).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});
