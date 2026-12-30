import type { Prisma } from "@/generated/prisma/client";
import { toE164 } from "@/lib/phone";

// Search and paging of the admin's contact list. The database does both, so
// the page receives only the contacts it shows.

export const CONTACTS_PAGE_SIZE = 50;
export const MAX_SEARCH_LENGTH = 200;

/** ILIKE treats these as wildcards and Prisma does not escape them: "a_b" must not find "axb" */
const literal = (text: string) => text.replace(/[\\%_]/g, "\\$&");

/** Contacts whose name, email or phone contains the text; undefined matches everyone */
export function contactSearchWhere(search: string): Prisma.ContactWhereInput | undefined {
  const term = search.trim();
  if (!term) return undefined;

  const contains = literal(term);
  // Phones are saved as +13463757534: "(346) 375" must find them too
  const digits = /^[\d\s().+-]+$/.test(term) ? (toE164(term) ?? term).replace(/\D/g, "") : "";
  return {
    OR: [
      { name: { contains, mode: "insensitive" } },
      { emails: { some: { email: { contains, mode: "insensitive" } } } },
      { phones: { some: { phone: { contains } } } },
      ...(digits ? [{ phones: { some: { phone: { contains: digits } } } }] : []),
    ],
  };
}

/** The page to show for a requested one: never before the first nor after the last */
export function clampPage(requested: number, total: number, pageSize: number = CONTACTS_PAGE_SIZE) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Number.isInteger(requested) ? Math.min(Math.max(requested, 1), pageCount) : 1;
  return { page, pageCount };
}

/** Address of the list with a search and a page; the defaults are left out */
export function contactsHref(search: string, page: number = 1): string {
  const params = new URLSearchParams();
  if (search.trim()) params.set("q", search.trim());
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/contacts?${query}` : "/contacts";
}
