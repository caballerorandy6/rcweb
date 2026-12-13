import { prisma } from "@/lib/prisma";

/**
 * Stops marketing to the contact that owns this address. Returns the contact
 * when it was subscribed (so the caller may confirm by email), null when the
 * address is unknown or already out.
 */
export async function optOutEmail(address: string) {
  const contact = await prisma.contact.findFirst({
    where: { emails: { some: { email: address } } },
    select: { id: true, name: true, locale: true, marketingConsent: true },
  });
  if (!contact || !contact.marketingConsent) return null;

  await prisma.contact.update({
    where: { id: contact.id },
    data: { marketingConsent: false },
  });
  return contact;
}
