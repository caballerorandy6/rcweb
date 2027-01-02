"use server";

import { reportError } from "@/lib/reportError";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { ActionResultSimple } from "@/types/common";
import { requireAdmin } from "@/lib/authGuard";
import { LeadStatus } from "@/generated/prisma/enums";
import { toE164 } from "@/lib/phone";
import { grantSms, isSmsStopped, withdrawSms } from "@/lib/sms/consent";
import { normalizeEmail } from "@/lib/contactEmail";
import { suppressedAddresses } from "@/lib/emailCampaign/suppression";
import { SUPPRESSION_VERBS, hasOnlyDeadAddresses } from "@/lib/emailCampaign/deliveryRules";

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

/**
 * What switching marketing emails on means for a contact whose addresses
 * campaigns skip. A spam complaint counts as an unsubscribe by the person:
 * the switch is refused. So it is when no address works because of a bounce:
 * the next check with Resend would switch it off again. With another address
 * that works, or only blocked ones, it is saved and the admin is told which
 * addresses stay skipped.
 */
async function readEmailConsentChange(contactId: string): Promise<{ error: string } | { notice?: string }> {
  const contact = await prisma.contact.findUnique({
    where: { id: contactId },
    select: { marketingConsent: true, emails: { select: { email: true } } },
  });
  if (!contact || contact.marketingConsent) return {};
  const suppressed = await suppressedAddresses();
  const skipped = contact.emails.flatMap(({ email }) => {
    const reason = suppressed.get(normalizeEmail(email));
    return reason ? [{ email, reason }] : [];
  });
  const complaint = skipped.find(({ reason }) => reason === "complaint");
  if (complaint) {
    return {
      error: `${complaint.email} ${SUPPRESSION_VERBS.complaint}, which counts as unsubscribing: marketing emails stay off for this contact`,
    };
  }
  if (skipped.length === 0) return {};
  const list = skipped.map(({ email, reason }) => `${email} ${SUPPRESSION_VERBS[reason]}`).join("; ");
  if (hasOnlyDeadAddresses(contact.emails.map(({ email }) => suppressed.get(normalizeEmail(email))))) {
    return { error: `${list}: marketing emails stay off for this contact. Add an address that works first` };
  }
  return {
    notice:
      skipped.length === contact.emails.length
        ? `Saved, but campaigns will still skip this contact: ${list}. Add an address that works.`
        : `Saved. Campaigns will still skip ${list}.`,
  };
}

/** Edit a contact's name, email consent, SMS permissions or pipeline status from the admin list */
export async function updateContactAction(
  id: string,
  input: UpdateContactInput
): Promise<ActionResultSimple & { notice?: string }> {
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

    const emailChange = data.marketingConsent === true ? await readEmailConsentChange(id) : {};
    if ("error" in emailChange) {
      return { success: false, error: emailChange.error };
    }

    await prisma.contact.update({ where: { id }, data });
    for (const { number, granted } of changes) {
      if (!granted) await withdrawSms(number);
      else if ((await grantSms(number, "admin")) === "stopped") return { success: false, error: stoppedError(number) };
    }

    return emailChange.notice ? { success: true, notice: emailChange.notice } : { success: true };
  } catch (error) {
    reportError("Error updating contact", error, { tags: { feature: "contacts" } });
    return { success: false, error: "Failed to update contact" };
  }
}
