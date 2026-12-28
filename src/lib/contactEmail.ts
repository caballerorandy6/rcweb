import { prisma } from "@/lib/prisma";

// Contact emails are saved lowercased, but rows from before that rule keep the
// capitals the visitor typed. Until those are cleaned, every lookup by address
// goes through here.

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

// Addresses per query: an admin may paste thousands of bounced ones
const CHUNK = 200;

/**
 * The ContactEmail rows of these mailboxes, whatever capitals they were saved
 * with, oldest contact first. One mailbox can come back more than once: the
 * column is unique by exact text, so "Ana@x.com" and "ana@x.com" may coexist.
 */
export async function findContactEmails(addresses: string | string[]) {
  const wanted = new Set([addresses].flat().map(normalizeEmail).filter(Boolean));
  const list = [...wanted];
  const rows = [];
  for (let i = 0; i < list.length; i += CHUNK) {
    rows.push(
      ...(await prisma.contactEmail.findMany({
        where: {
          OR: list.slice(i, i + CHUNK).map((email) => ({ email: { equals: email, mode: "insensitive" as const } })),
        },
        select: {
          id: true,
          email: true,
          contactId: true,
          contact: { select: { id: true, name: true, locale: true, marketingConsent: true } },
        },
        orderBy: { contact: { createdAt: "asc" } },
      }))
    );
  }
  // The database compares with ILIKE, where "_" and "%" are wildcards:
  // "a_b@x.com" must not bring "axb@x.com" along
  return rows.filter((row) => wanted.has(normalizeEmail(row.email)));
}
