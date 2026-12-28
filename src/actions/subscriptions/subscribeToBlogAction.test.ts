import { afterEach, describe, expect, it, vi } from "vitest";

const { findMany, update, create, notify, checkActionRateLimit } = vi.hoisted(() => ({
  findMany: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  notify: vi.fn(),
  checkActionRateLimit: vi.fn(),
}));

vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/prisma", () => ({ prisma: { contactEmail: { findMany }, contact: { update, create } } }));
vi.mock("@/lib/rateLimit", () => ({ checkActionRateLimit, rateLimiters: { contact: {} } }));
vi.mock("@/lib/email/senders/sendNewLeadNotification", () => ({ sendNewLeadNotification: notify }));

import { subscribeToBlogAction } from "./subscribeToBlogAction";

const subscribed = { success: true, message: "blog.subscribed" };

const row = (id: string, marketingConsent: boolean, email = "ana@example.com") => ({
  id: `e-${id}`,
  email,
  contactId: id,
  contact: { id, marketingConsent },
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("subscribeToBlogAction", () => {
  it("stops a caller over the rate limit", async () => {
    checkActionRateLimit.mockResolvedValue({ success: false });

    expect(await subscribeToBlogAction({ email: "ana@example.com" })).toEqual({ success: false, message: "blog.tooMany" });
    expect(findMany).not.toHaveBeenCalled();
  });

  it("adds a new address and tells the admin", async () => {
    checkActionRateLimit.mockResolvedValue({ success: true });
    findMany.mockResolvedValueOnce([]);
    notify.mockResolvedValue(undefined);

    expect(await subscribeToBlogAction({ email: "Ana@Example.com" })).toEqual(subscribed);
    expect(create.mock.calls[0][0].data.emails).toEqual({ create: { email: "ana@example.com" } });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("answers the same for an address already on the list, changing nothing", async () => {
    checkActionRateLimit.mockResolvedValue({ success: true });
    findMany.mockResolvedValueOnce([row("c1", true)]);

    expect(await subscribeToBlogAction({ email: "ana@example.com" })).toEqual(subscribed);
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("turns the consent back on for a known contact without a new lead email", async () => {
    checkActionRateLimit.mockResolvedValue({ success: true });
    findMany.mockResolvedValueOnce([row("c1", false)]);

    expect(await subscribeToBlogAction({ email: "ana@example.com" })).toEqual(subscribed);
    expect(update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { marketingConsent: true } });
    expect(notify).not.toHaveBeenCalled();
  });

  it("does not create a second contact for a mailbox saved with capitals", async () => {
    checkActionRateLimit.mockResolvedValue({ success: true });
    findMany.mockResolvedValueOnce([row("c1", false, "Ana@Example.com")]);

    expect(await subscribeToBlogAction({ email: "ana@example.com" })).toEqual(subscribed);
    expect(findMany.mock.calls[0][0].where).toEqual({
      OR: [{ email: { equals: "ana@example.com", mode: "insensitive" } }],
    });
    expect(update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { marketingConsent: true } });
    expect(create).not.toHaveBeenCalled();
  });

  it("turns the consent on for one contact only when the mailbox is saved twice", async () => {
    checkActionRateLimit.mockResolvedValue({ success: true });
    findMany.mockResolvedValueOnce([row("c1", false, "Ana@Example.com"), row("c2", false)]);

    await subscribeToBlogAction({ email: "ana@example.com" });

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { marketingConsent: true } });
  });
});
