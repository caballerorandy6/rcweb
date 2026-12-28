import { beforeEach, describe, expect, it, vi } from "vitest";

const { contact, contactEmail } = vi.hoisted(() => ({
  contact: { delete: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
  contactEmail: { findMany: vi.fn(), deleteMany: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: { contact, contactEmail } }));
vi.mock("@/lib/authGuard", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ authorized: true, userId: "admin" }),
}));

import { deleteContactAction } from "./deleteContactAction";
import { deleteFailedEmailsAction } from "./deleteFailedEmailsAction";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("deleteContactAction", () => {
  it("rejects an id that is not a uuid", async () => {
    const result = await deleteContactAction("nope");
    expect(result).toEqual({ success: false, error: "Invalid contact" });
    expect(contact.delete).not.toHaveBeenCalled();
  });
});

describe("deleteFailedEmailsAction", () => {
  it("rejects a list that is not of email strings", async () => {
    const result = await deleteFailedEmailsAction([123] as never);
    expect(result.success).toBe(false);
    expect(contactEmail.deleteMany).not.toHaveBeenCalled();
  });

  it("only removes contacts left empty by this deletion, not every empty contact", async () => {
    contactEmail.findMany.mockResolvedValue([{ id: "e1", email: "bad@x.com", contactId: "c1" }]);
    contactEmail.deleteMany.mockResolvedValue({ count: 1 });
    contact.findMany.mockResolvedValue([{ id: "c1" }]);
    contact.deleteMany.mockResolvedValue({ count: 1 });

    await deleteFailedEmailsAction(["Bad@x.com"]);

    expect(contact.findMany).toHaveBeenCalledWith({
      where: { id: { in: ["c1"] }, emails: { none: {} }, phones: { none: {} } },
      select: { id: true },
    });
    expect(contact.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["c1"] } } });
  });

  it("deletes an address that was saved with capitals", async () => {
    contactEmail.findMany.mockResolvedValue([{ id: "e1", email: "Bad@X.com", contactId: "c1" }]);
    contactEmail.deleteMany.mockResolvedValue({ count: 1 });
    contact.findMany.mockResolvedValue([]);

    const result = await deleteFailedEmailsAction(["bad@x.com"]);

    expect(contactEmail.findMany.mock.calls[0][0].where).toEqual({
      OR: [{ email: { equals: "bad@x.com", mode: "insensitive" } }],
    });
    expect(contactEmail.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["e1"] } } });
    expect(result).toEqual({ success: true, data: { deletedCount: 1, cleanedContactsCount: 0 } });
  });
});
