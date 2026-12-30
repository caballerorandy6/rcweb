import { beforeEach, describe, expect, it, vi } from "vitest";

const { contact, emailSuppression } = vi.hoisted(() => ({
  contact: { findMany: vi.fn() },
  emailSuppression: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: { contact, emailSuppression } }));

import { campaignRecipients } from "./recipients";

beforeEach(() => {
  vi.resetAllMocks();
  emailSuppression.findMany.mockResolvedValue([]);
});

describe("campaignRecipients", () => {
  it("reads only the contacts with marketing emails on", async () => {
    contact.findMany.mockResolvedValue([]);
    await campaignRecipients();
    expect(contact.findMany.mock.calls[0][0].where).toMatchObject({ marketingConsent: true });
  });

  it("keeps the working address of a contact whose other address bounced", async () => {
    contact.findMany.mockResolvedValue([
      { name: "Ana", locale: "es", emails: [{ email: "old@example.com" }, { email: "new@example.com" }] },
    ]);
    emailSuppression.findMany.mockResolvedValue([{ email: "old@example.com", reason: "bounce" }]);

    const result = await campaignRecipients();

    expect(result.recipients).toEqual([{ to: "new@example.com", contactName: "Ana", locale: "es" }]);
    expect(result).toMatchObject({ contacts: 1, skipped: 1 });
  });

  it("leaves out a contact whose only address bounced, whatever capitals it was saved with", async () => {
    contact.findMany.mockResolvedValue([
      { name: "Ana", locale: "en", emails: [{ email: "Gone@Example.com" }] },
      { name: "Ben", locale: "en", emails: [{ email: "ben@example.com" }] },
    ]);
    emailSuppression.findMany.mockResolvedValue([{ email: "gone@example.com", reason: "bounce" }]);

    const result = await campaignRecipients();

    expect(result.recipients.map((r) => r.to)).toEqual(["ben@example.com"]);
    expect(result).toMatchObject({ contacts: 1, skipped: 1 });
  });

  it("writes once to a mailbox saved twice with different capitals", async () => {
    contact.findMany.mockResolvedValue([
      { name: "Ana", locale: "en", emails: [{ email: "ana@example.com" }] },
      { name: "Ana B", locale: "en", emails: [{ email: "Ana@Example.com" }] },
    ]);

    expect((await campaignRecipients()).recipients.map((r) => r.to)).toEqual(["ana@example.com"]);
  });
});
