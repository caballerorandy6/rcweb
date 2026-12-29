"use server";

import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";
import { getSmsRecipients } from "@/lib/sms/consent";

const EMPTY = {
  eligibleContacts: 0,
  totalContacts: 0,
  totalPhones: 0,
  estimatedCost: 0,
  consentPercentage: 0,
};

// Función helper para obtener estadísticas de SMS
export const getSmsStatsAction = async () => {
  // A session that ran out is not a failure: same empty answer, no report
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) return EMPTY;

  try {
    // The same list the campaign sends to, so the count is what goes out
    const [recipients, totalPhones, totalContacts] = await Promise.all([
      getSmsRecipients(),
      prisma.contactPhone.count(),
      prisma.contact.count(),
    ]);
    const phonesWithConsent = recipients.length;

    const costPerSms = 0.0079; // Costo por SMS en USA con Twilio
    const estimatedCost = phonesWithConsent * costPerSms;

    return {
      eligibleContacts: phonesWithConsent, // Números con permiso de SMS
      totalContacts,
      totalPhones,
      estimatedCost,
      consentPercentage:
        totalPhones > 0
          ? Math.round((phonesWithConsent / totalPhones) * 100)
          : 0,
    };
  } catch (error) {
    reportError("Error getting SMS stats", error, { tags: { feature: "stats" } });
    return EMPTY;
  }
};
