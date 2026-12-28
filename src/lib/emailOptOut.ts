import { prisma } from "@/lib/prisma";
import { findContactEmails } from "@/lib/contactEmail";

/**
 * Stops marketing to every contact that owns this address, however it was
 * capitalized when saved. Returns the first contact that was subscribed (so
 * the caller may confirm by email), null when the address is unknown or
 * already out.
 */
export async function optOutEmail(address: string) {
  const subscribed = (await findContactEmails(address))
    .map((row) => row.contact)
    .filter((contact) => contact.marketingConsent);
  if (subscribed.length === 0) return null;

  await prisma.contact.updateMany({
    where: { id: { in: [...new Set(subscribed.map((contact) => contact.id))] } },
    data: { marketingConsent: false },
  });
  return subscribed[0];
}
