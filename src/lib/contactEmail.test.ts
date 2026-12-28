import { afterEach, describe, expect, it, vi } from "vitest";

const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { contactEmail: { findMany } } }));

import { findContactEmails, normalizeEmail } from "./contactEmail";

const row = (email: string, contactId = "c1") => ({ id: `e-${email}`, email, contactId, contact: { id: contactId } });

afterEach(() => {
  vi.resetAllMocks();
});

describe("normalizeEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  John.Doe@Gmail.com ")).toBe("john.doe@gmail.com");
  });
});

describe("findContactEmails", () => {
  it("asks for the address without regard to case", async () => {
    findMany.mockResolvedValue([row("John.Doe@Gmail.com")]);

    const found = await findContactEmails(" JOHN.DOE@gmail.com ");

    expect(findMany.mock.calls[0][0].where).toEqual({
      OR: [{ email: { equals: "john.doe@gmail.com", mode: "insensitive" } }],
    });
    expect(found.map((r) => r.email)).toEqual(["John.Doe@Gmail.com"]);
  });

  it("returns every row of a mailbox saved twice with different capitals", async () => {
    findMany.mockResolvedValue([row("Ana@x.com", "c1"), row("ana@x.com", "c2")]);

    expect((await findContactEmails("ana@x.com")).map((r) => r.contactId)).toEqual(["c1", "c2"]);
  });

  it("drops a row the database matched through a wildcard character", async () => {
    findMany.mockResolvedValue([row("a_b@x.com"), row("axb@x.com", "c2")]);

    expect((await findContactEmails("a_b@x.com")).map((r) => r.email)).toEqual(["a_b@x.com"]);
  });

  it("looks a long list up in several queries, each address once", async () => {
    findMany.mockResolvedValue([]);
    const addresses = Array.from({ length: 450 }, (_, i) => `user${i}@x.com`);

    await findContactEmails([...addresses, "USER0@x.com"]);

    expect(findMany.mock.calls.map(([args]) => args.where.OR.length)).toEqual([200, 200, 50]);
  });

  it("does not query for an empty list", async () => {
    expect(await findContactEmails([" "])).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});
