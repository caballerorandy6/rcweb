"use server";

import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";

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
    // Contar teléfonos con consentimiento de marketing
    const phonesWithConsent = await prisma.contactPhone.count({
      where: {
        contact: {
          marketingConsent: true,
        },
      },
    });

    // Total de teléfonos en la base de datos
    const totalPhones = await prisma.contactPhone.count();

    // Total de contactos
    const totalContacts = await prisma.contact.count();

    const costPerSms = 0.0079; // Costo por SMS en USA con Twilio
    const estimatedCost = phonesWithConsent * costPerSms;

    return {
      eligibleContacts: phonesWithConsent, // Número de teléfonos con consentimiento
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
