"use server";

import { reportError } from "@/lib/reportError";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { ActionResultSimple } from "@/types/common";
import { requireAdmin } from "@/lib/authGuard";
import { LeadStatus } from "@/generated/prisma/enums";
import { toE164 } from "@/lib/phone";
import { grantSms, isSmsStopped, withdrawSms } from "@/lib/sms/consent";

const UpdateContactSchema = z
  .object({
    name: z.string().trim().min(2, "Name is too short").max(100, "Name is too long"),
    marketingConsent: z.boolean(),
    leadStatus: z.enum(LeadStatus),
    // Permission to text, one entry per number that changes
    sms: z.array(z.object({ phoneId: z.uuid(), granted: z.boolean() })).max(50),
  })
  .partial();

export type UpdateContactInput = z.infer<typeof UpdateContactSchema>;

const stoppedError = (number: string) =>
  `${number} texted STOP: only a START from that number turns its texts on again`;

/** The numbers to change, or why one of them cannot: nothing is saved then */
async function readSmsChanges(contactId: string, sms: NonNullable<UpdateContactInput["sms"]>) {
  if (sms.length === 0) return [];
  const phones = await prisma.contactPhone.findMany({
    where: { contactId, id: { in: sms.map(({ phoneId }) => phoneId) } },
    select: { id: true, phone: true },
  });
  const changes: { number: string; granted: boolean }[] = [];
  for (const { phoneId, granted } of sms) {
    const phone = phones.find(({ id }) => id === phoneId)?.phone;
    if (!phone) return "That phone is no longer on this contact. Reload the page.";
    const number = toE164(phone);
    if (!number) return `${phone} is not a valid phone number, so it cannot receive texts`;
    if (granted && (await isSmsStopped(number))) return stoppedError(number);
    changes.push({ number, granted });
  }
  return changes;
}

/** Edit a contact's name, email consent, SMS permissions or pipeline status from the admin list */
export async function updateContactAction(
  id: string,
  input: UpdateContactInput
): Promise<ActionResultSimple> {
  try {
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error };
    }

    const parsed = UpdateContactSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false, error: z.prettifyError(parsed.error) };
    }
    if (!z.uuid().safeParse(id).success) {
      return { success: false, error: "Invalid contact" };
    }

    const { sms = [], ...data } = parsed.data;
    const changes = await readSmsChanges(id, sms);
    if (typeof changes === "string") {
      return { success: false, error: changes };
    }

    await prisma.contact.update({ where: { id }, data });
    for (const { number, granted } of changes) {
      if (!granted) await withdrawSms(number);
      else if ((await grantSms(number, "admin")) === "stopped") return { success: false, error: stoppedError(number) };
    }

    return { success: true };
  } catch (error) {
    reportError("Error updating contact", error, { tags: { feature: "contacts" } });
    return { success: false, error: "Failed to update contact" };
  }
}
