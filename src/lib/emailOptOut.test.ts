import { afterEach, describe, expect, it, vi } from "vitest";

const { findMany, updateMany } = vi.hoisted(() => ({ findMany: vi.fn(), updateMany: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { contactEmail: { findMany }, contact: { updateMany } } }));

import { optOutEmail } from "./emailOptOut";

const row = (email: string, id: string, marketingConsent: boolean) => ({
  id: `e-${id}`,
  email,
  contactId: id,
  contact: { id, name: "John", locale: "en", marketingConsent },
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("optOutEmail", () => {
  it("unsubscribes a contact saved with capitals from the lowercase address of the link", async () => {
    findMany.mockResolvedValue([row("John.Doe@Gmail.com", "c1", true)]);

    const contact = await optOutEmail("john.doe@gmail.com");

    expect(findMany.mock.calls[0][0].where).toEqual({
      OR: [{ email: { equals: "john.doe@gmail.com", mode: "insensitive" } }],
    });
    expect(updateMany).toHaveBeenCalledWith({ where: { id: { in: ["c1"] } }, data: { marketingConsent: false } });
    expect(contact).toMatchObject({ id: "c1", name: "John", locale: "en" });
  });

  it("unsubscribes every contact that holds the mailbox", async () => {
    findMany.mockResolvedValue([
      row("John.Doe@Gmail.com", "c1", true),
      row("john.doe@gmail.com", "c2", true),
      row("JOHN.DOE@gmail.com", "c3", false),
    ]);

    const contact = await optOutEmail("john.doe@gmail.com");

    expect(updateMany).toHaveBeenCalledWith({ where: { id: { in: ["c1", "c2"] } }, data: { marketingConsent: false } });
    expect(contact?.id).toBe("c1");
  });

  it("changes nothing for an unknown address or one already out", async () => {
    findMany.mockResolvedValueOnce([]);
    expect(await optOutEmail("nobody@x.com")).toBeNull();

    findMany.mockResolvedValueOnce([row("Ana@x.com", "c1", false)]);
    expect(await optOutEmail("ana@x.com")).toBeNull();

    expect(updateMany).not.toHaveBeenCalled();
  });
});
