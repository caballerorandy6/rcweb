"use server";

import { reportError } from "@/lib/reportError";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { ActionResult } from "@/types/common";
import { requireAdmin } from "@/lib/authGuard";

const PhoneListSchema = z.array(z.string().trim().min(7).max(32)).min(1).max(5000);

export async function deleteFailedPhonesAction(
  phoneNumbers: string[]
): Promise<ActionResult<{ deletedCount: number }>> {
  try {
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error };
    }

    if (!PhoneListSchema.safeParse(phoneNumbers).success) {
      return {
        success: false,
        error: "Provide between 1 and 5,000 phone numbers",
      };
    }

    // Función para normalizar números (quitar espacios, guiones, paréntesis)
    const normalize = (phone: string) => {
      let cleaned = phone.replace(/[\s\-\(\)]/g, "");
      if (!cleaned.startsWith("+")) {
        cleaned = `+${cleaned}`;
      }
      return cleaned;
    };

    // Normalizar números recibidos
    const normalizedNumbers = phoneNumbers.map(normalize);

    // Obtener TODOS los teléfonos de la BD y buscar coincidencias normalizadas
    const allPhones = await prisma.contactPhone.findMany({
      select: {
        id: true,
        phone: true,
      },
    });

    // Encontrar IDs de teléfonos que coinciden después de normalizar
    const phoneIdsToDelete = allPhones
      .filter((dbPhone) => {
        const normalizedDbPhone = normalize(dbPhone.phone);
        return normalizedNumbers.includes(normalizedDbPhone);
      })
      .map((p) => p.id);

    // Eliminar teléfonos por ID
    const result = await prisma.contactPhone.deleteMany({
      where: {
        id: {
          in: phoneIdsToDelete,
        },
      },
    });

    return {
      success: true,
      data: {
        deletedCount: result.count,
      },
    };
  } catch (error) {
    reportError("Error deleting failed phones", error, { tags: { feature: "contacts" } });
    const errorObj = error as { message?: string };
    return {
      success: false,
      error: errorObj?.message || "Failed to delete phone numbers",
    };
  }
}
