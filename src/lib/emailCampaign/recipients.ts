import { prisma } from "@/lib/prisma";
import { normalizeEmail } from "@/lib/contactEmail";
import { suppressedAddresses } from "@/lib/emailCampaign/suppression";
import type { Locale } from "@/i18n/routing";

export type CampaignRecipient = { to: string; contactName: string; locale: Locale };

/**
 * Who a campaign may write to right now: every address of the contacts with
 * marketing emails on, minus the addresses that bounced for good, reported
 * spam or are blocked in Resend. A contact with two addresses keeps the one
 * that still works. The same mailbox saved twice with different capitals is
 * written to once.
 */
export async function campaignRecipients(): Promise<{
  recipients: CampaignRecipient[];
  /** Contacts with at least one address a campaign can reach */
  contacts: number;
  /** Addresses left out because they are suppressed */
  skipped: number;
}> {
  const [contactsWithEmail, suppressed] = await Promise.all([
    prisma.contact.findMany({
      where: { marketingConsent: true, emails: { some: {} } },
      select: { name: true, locale: true, emails: { select: { email: true } } },
    }),
    suppressedAddresses(),
  ]);

  const recipients: CampaignRecipient[] = [];
  const taken = new Set<string>();
  let contacts = 0;
  let skipped = 0;
  for (const contact of contactsWithEmail) {
    let reachable = false;
    for (const { email } of contact.emails) {
      const address = normalizeEmail(email);
      if (suppressed.has(address)) {
        skipped++;
        continue;
      }
      reachable = true;
      if (taken.has(address)) continue;
      taken.add(address);
      recipients.push({ to: email, contactName: contact.name, locale: contact.locale });
    }
    if (reachable) contacts++;
  }
  return { recipients, contacts, skipped };
}
