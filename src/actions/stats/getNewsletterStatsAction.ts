"use server";

import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";

const NO_CONTACTS = { eligible: 0, total: 0, percentage: 0 };
const NO_EMAILS = { eligibleEmails: 0, totalEmails: 0, consentPercentage: 0 };

// Obtener estadísticas de contactos elegibles
export const getNumberOfEligibleContactsAction = async () => {
  // A session that ran out is not a failure: same empty answer, no report
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) return NO_CONTACTS;

  try {
    // Total de contactos con consentimiento Y que tienen email
    const eligible = await prisma.contact.count({
      where: {
        marketingConsent: true,
        emails: {
          some: {}, // Al menos un email
        },
      },
    });

    // Total de contactos
    const total = await prisma.contact.count();

    const percentage = total > 0 ? Math.round((eligible / total) * 100) : 0;

    return {
      eligible,
      total,
      percentage,
    };
  } catch (error) {
    reportError("Error getting contact stats", error, { tags: { feature: "stats" } });
    return NO_CONTACTS;
  }
};

// Obtener estadísticas de emails elegibles
export const getNumberOfEligibleEmailsAction = async () => {
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) return NO_EMAILS;

  try {
    // Emails de contactos con consentimiento
    const eligibleEmails = await prisma.contactEmail.count({
      where: {
        contact: {
          marketingConsent: true,
        },
      },
    });

    // Total de emails en el sistema
    const totalEmails = await prisma.contactEmail.count();

    const consentPercentage =
      totalEmails > 0 ? Math.round((eligibleEmails / totalEmails) * 100) : 0;

    return {
      eligibleEmails,
      totalEmails,
      consentPercentage,
    };
  } catch (error) {
    reportError("Error getting email stats", error, { tags: { feature: "stats" } });
    return NO_EMAILS;
  }
};
