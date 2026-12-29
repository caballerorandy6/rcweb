"use server";

import { reportError } from "@/lib/reportError";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { ActionResult } from "@/types/common";
import { requireAdmin } from "@/lib/authGuard";
import { toE164 } from "@/lib/phone";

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

    // Same number whatever its format; one that cannot be read matches as typed
    const sameNumber = (phone: string) => toE164(phone) ?? phone.trim();
    const failedNumbers = new Set(phoneNumbers.map(sameNumber));

    // Obtener TODOS los teléfonos de la BD y buscar coincidencias normalizadas
    const allPhones = await prisma.contactPhone.findMany({
      select: {
        id: true,
        phone: true,
      },
    });

    // Encontrar IDs de teléfonos que coinciden después de normalizar
    const phoneIdsToDelete = allPhones
      .filter((dbPhone) => failedNumbers.has(sameNumber(dbPhone.phone)))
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
