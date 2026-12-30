import { beforeEach, describe, expect, it, vi } from "vitest";

const { quote, project, markQuoteAccepted } = vi.hoisted(() => ({
  quote: { findUnique: vi.fn(), updateMany: vi.fn() },
  project: { findFirst: vi.fn() },
  markQuoteAccepted: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: { quote, project } }));
vi.mock("@/lib/authGuard", () => ({ requireAdmin: vi.fn(async () => ({ authorized: true, userId: "admin" })) }));
vi.mock("@/lib/quote/markQuoteAccepted", () => ({ markQuoteAccepted }));
vi.mock("@/lib/reportError", () => ({ reportError: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { requireAdmin } from "@/lib/authGuard";
import { recoverQuoteAction } from "./recoverQuoteAction";

const ID = "6b1d2c3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const sentAt = new Date("2026-11-01T12:00:00Z");
const stuck = (overrides = {}) => ({
  id: ID,
  status: "accepted",
  projectId: null,
  acceptedAt: null,
  email: "ana@example.com",
  planName: "Website",
  totalAmount: 200000,
  sentAt,
  createdAt: sentAt,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  quote.findUnique.mockResolvedValue(stuck());
  quote.updateMany.mockResolvedValue({ count: 1 });
  project.findFirst.mockResolvedValue(null);
  markQuoteAccepted.mockResolvedValue(true);
});

describe("recoverQuoteAction", () => {
  it("reopens the quote when no project was created", async () => {
    expect(await recoverQuoteAction(ID)).toEqual({ success: true, data: { outcome: "reopened" } });
    expect(quote.updateMany).toHaveBeenCalledWith({
      where: { id: ID, status: "accepted", projectId: null, acceptedAt: null },
      data: { status: "sent" },
    });
  });

  it("links the project that was created, instead of letting a second one be created", async () => {
    project.findFirst.mockResolvedValue({ id: "p1", projectCode: "AB3K9Z" });

    expect(await recoverQuoteAction(ID)).toMatchObject({ success: true, data: { outcome: "linked", projectCode: "AB3K9Z" } });
    expect(project.findFirst.mock.calls[0][0].where).toEqual({
      email: "ana@example.com",
      planName: "Website",
      totalAmount: 200000,
      quote: { is: null },
      createdAt: { gte: sentAt },
    });
    expect(markQuoteAccepted).toHaveBeenCalledWith(ID, "p1");
    expect(quote.updateMany).not.toHaveBeenCalled();
  });

  it("does not touch a quote that is fine, not even one whose project was deleted", async () => {
    for (const fine of [{ status: "sent" }, { projectId: "p1" }, { acceptedAt: sentAt }]) {
      quote.findUnique.mockResolvedValue(stuck(fine));
      expect((await recoverQuoteAction(ID)).success).toBe(false);
    }
    expect(quote.updateMany).not.toHaveBeenCalled();
  });

  it("gives way to a payment that accepts the quote at the same moment", async () => {
    quote.updateMany.mockResolvedValue({ count: 0 });

    expect((await recoverQuoteAction(ID)).success).toBe(false);
  });

  it("is only for the admin", async () => {
    vi.mocked(requireAdmin).mockResolvedValueOnce({ authorized: false, error: "Unauthorized" } as never);

    expect(await recoverQuoteAction(ID)).toEqual({ success: false, error: "Unauthorized" });
    expect(quote.findUnique).not.toHaveBeenCalled();
  });
});
