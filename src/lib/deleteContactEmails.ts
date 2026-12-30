// Not a Server Action module: it checks no session. The panel reaches it
// through deleteFailedEmailsAction, the campaign batches call it directly.
import { prisma } from "@/lib/prisma";
import { findContactEmails } from "@/lib/contactEmail";

export type DeletedContactEmails = {
  deletedCount: number;
  cleanedContactsCount: number;
};

/** Removes these addresses from the contacts, and the contacts left with no way to reach them */
export async function deleteContactEmails(emailAddresses: string[]): Promise<DeletedContactEmails> {
  // Get all ContactEmail records that match, also those saved with capitals
  const contactEmailsToDelete = await findContactEmails(emailAddresses);

  // Delete ContactEmail records
  const result = await prisma.contactEmail.deleteMany({
    where: {
      id: {
        in: contactEmailsToDelete.map((ce) => ce.id),
      },
    },
  });

  // Remove the contacts this deletion left with no email and no phone
  // (only those: other contacts without either are not ours to touch)
  const affectedContactIds = [...new Set(contactEmailsToDelete.map((ce) => ce.contactId))];
  const contactsWithoutEmailsOrPhones = await prisma.contact.findMany({
    where: {
      id: { in: affectedContactIds },
      emails: { none: {} },
      phones: { none: {} },
    },
    select: { id: true },
  });

  if (contactsWithoutEmailsOrPhones.length > 0) {
    await prisma.contact.deleteMany({
      where: {
        id: {
          in: contactsWithoutEmailsOrPhones.map((c) => c.id),
        },
      },
    });
  }

  return {
    deletedCount: result.count,
    cleanedContactsCount: contactsWithoutEmailsOrPhones.length,
  };
}
