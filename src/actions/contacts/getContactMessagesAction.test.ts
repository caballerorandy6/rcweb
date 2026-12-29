import { beforeEach, describe, expect, it, vi } from "vitest";

const { findMany, requireAdmin } = vi.hoisted(() => ({ findMany: vi.fn(), requireAdmin: vi.fn() }));

vi.mock("@/lib/prisma", () => ({ prisma: { contactMessage: { findMany } } }));
vi.mock("@/lib/authGuard", () => ({ requireAdmin }));
vi.mock("@/lib/reportError", () => ({ reportError: vi.fn() }));

import { getContactMessagesAction } from "./getContactMessagesAction";

const contactId = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const rows = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `m${i}`,
    body: `Message ${i}`,
    source: "contact_form",
    serviceInterest: null,
    createdAt: new Date(2026, 0, 1, 0, count - i),
  }));

beforeEach(() => {
  vi.resetAllMocks();
  requireAdmin.mockResolvedValue({ authorized: true, userId: "admin" });
});

describe("getContactMessagesAction", () => {
  it("reads nothing for someone who is not an admin", async () => {
    requireAdmin.mockResolvedValue({ authorized: false, error: "Not authenticated" });

    expect(await getContactMessagesAction(contactId)).toEqual({ success: false, error: "Not authenticated" });
    expect(findMany).not.toHaveBeenCalled();
  });

  it("rejects an id that is not a uuid and a page that is not a count", async () => {
    expect((await getContactMessagesAction("abc")).success).toBe(false);
    expect((await getContactMessagesAction(contactId, -1)).success).toBe(false);
    expect((await getContactMessagesAction(contactId, 1.5)).success).toBe(false);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("returns that contact's messages newest first, with nothing older to show", async () => {
    findMany.mockResolvedValue(rows(3));

    const result = await getContactMessagesAction(contactId);

    expect(findMany.mock.calls[0][0]).toMatchObject({
      where: { contactId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: 0,
      take: 21,
    });
    expect(result).toMatchObject({ success: true, data: { hasMore: false } });
    expect(result.success && result.data.messages).toHaveLength(3);
  });

  it("returns one page and says when there are older messages", async () => {
    findMany.mockResolvedValue(rows(21));

    const result = await getContactMessagesAction(contactId, 20);

    expect(findMany.mock.calls[0][0].skip).toBe(20);
    expect(result.success && result.data.hasMore).toBe(true);
    expect(result.success && result.data.messages).toHaveLength(20);
  });

  it("answers with an error instead of throwing when the database fails", async () => {
    findMany.mockRejectedValue(new Error("down"));

    expect(await getContactMessagesAction(contactId)).toEqual({
      success: false,
      error: "The messages could not be loaded",
    });
  });
});
