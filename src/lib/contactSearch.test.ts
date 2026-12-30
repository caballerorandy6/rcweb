import { describe, expect, it } from "vitest";
import { clampPage, contactSearchWhere, contactsHref } from "./contactSearch";

const phones = (search: string) =>
  (contactSearchWhere(search)?.OR ?? []).flatMap((rule) => (rule.phones ? [rule.phones.some?.phone] : []));

describe("contactSearchWhere", () => {
  it("matches everyone without a search", () => {
    expect(contactSearchWhere("")).toBeUndefined();
    expect(contactSearchWhere("   ")).toBeUndefined();
  });

  it("looks in names and emails without caring about capitals", () => {
    const contains = { contains: "Ana", mode: "insensitive" };
    expect(contactSearchWhere(" Ana ")).toEqual({
      OR: [{ name: contains }, { emails: { some: { email: contains } } }, { phones: { some: { phone: { contains: "Ana" } } } }],
    });
  });

  it("takes wildcards literally", () => {
    expect(contactSearchWhere("a_b%\\")?.OR?.[0]).toEqual({ name: { contains: "a\\_b\\%\\\\", mode: "insensitive" } });
  });

  it("finds a phone however it is typed", () => {
    expect(phones("(346) 375")).toContainEqual({ contains: "346375" });
    expect(phones("346-375-7534")).toContainEqual({ contains: "13463757534" });
    expect(phones("Suite 346")).toEqual([{ contains: "Suite 346" }]);
    expect(phones("-")).toEqual([{ contains: "-" }]);
  });
});

describe("clampPage", () => {
  it.each([
    [1, 638, { page: 1, pageCount: 13 }],
    [13, 638, { page: 13, pageCount: 13 }],
    [99, 638, { page: 13, pageCount: 13 }],
    [0, 638, { page: 1, pageCount: 13 }],
    [Number.NaN, 638, { page: 1, pageCount: 13 }],
    [1.5, 638, { page: 1, pageCount: 13 }],
    [2, 50, { page: 1, pageCount: 1 }],
    [3, 0, { page: 1, pageCount: 1 }],
  ])("page %s of %s contacts", (requested, total, expected) => {
    expect(clampPage(requested, total)).toEqual(expected);
  });
});

describe("contactsHref", () => {
  it("leaves out what is default", () => {
    expect(contactsHref("")).toBe("/contacts");
    expect(contactsHref(" ana ", 1)).toBe("/contacts?q=ana");
    expect(contactsHref("a+b@x.com", 3)).toBe("/contacts?q=a%2Bb%40x.com&page=3");
  });
});
