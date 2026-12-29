import { prisma } from "@/lib/prisma";
import { toE164 } from "@/lib/phone";
import { smsCommand } from "@/lib/sms/keywords";
import type { SmsConsentSource } from "@/generated/prisma/enums";

// The permission to send marketing texts belongs to a phone number, not to a
// contact, and has nothing to do with the email consent (marketingConsent).
// This is the only module that writes it. A number that texted STOP is
// "stopped" and only a START from that same number lifts it: neither a form
// nor the admin can.

const phoneRow = {
  id: true,
  phone: true,
  contactId: true,
  smsConsent: true,
  smsConsentAt: true,
  contact: { select: { name: true } },
} as const;

/**
 * Every saved row of a number (E.164). There is one, except for old numbers
 * saved twice in different formats, which the migration left as they were:
 * for the person who texts STOP they are the same phone.
 */
export async function findPhoneRows(number: string) {
  const rows = await prisma.contactPhone.findMany({
    where: {
      OR: [
        { phone: number },
        // Anything that is not plain E.164: a handful of old rows
        { NOT: { phone: { startsWith: "+" } } },
        ...[" ", "-", "(", "."].map((mark) => ({ phone: { contains: mark } })),
      ],
    },
    select: phoneRow,
  });
  return rows.filter((row) => row.phone === number || toE164(row.phone) === number);
}

/**
 * When the number texted STOP, if that is the last opt-in or opt-out word it
 * sent. Read from the log because it outlives the contact: deleting it and
 * adding the number again must not lose the STOP.
 */
async function loggedStopAt(number: string): Promise<Date | null> {
  const texts = await prisma.smsLog.findMany({
    where: { phoneNumber: number, direction: "received" },
    orderBy: { createdAt: "desc" },
    select: { message: true, createdAt: true },
  });
  const last = texts.find(({ message }) => ["OPT_IN", "OPT_OUT"].includes(smsCommand(message) ?? ""));
  return last && smsCommand(last.message) === "OPT_OUT" ? last.createdAt : null;
}

const ids = (rows: { id: string }[]) => ({ in: rows.map((row) => row.id) });

/** START from the number itself: the only way back after a STOP */
export async function startSms(rows: { id: string }[]) {
  await prisma.contactPhone.updateMany({
    where: { id: ids(rows) },
    data: { smsConsent: "granted", smsConsentAt: new Date(), smsConsentSource: "start_sms" },
  });
}

/** STOP from the number, or Twilio refusing to text it because of one */
export async function stopSms(rows: { id: string }[], source: "stop_sms" | "twilio_block") {
  await prisma.contactPhone.updateMany({
    where: { id: ids(rows), smsConsent: { not: "stopped" } },
    data: { smsConsent: "stopped", smsConsentAt: new Date(), smsConsentSource: source },
  });
}

type PhoneRow = Awaited<ReturnType<typeof findPhoneRows>>[number];

/** Since when only a START from the number can turn its texts on, or null */
async function stoppedSince(number: string, rows: PhoneRow[]): Promise<Date | null> {
  const stopped = rows.find((row) => row.smsConsent === "stopped");
  if (stopped) return stopped.smsConsentAt ?? new Date();
  // With permission today, its last word was not a STOP even if the log missed the START
  if (rows.some((row) => row.smsConsent === "granted")) return null;
  return loggedStopAt(number);
}

export async function isSmsStopped(number: string): Promise<boolean> {
  return (await stoppedSince(number, await findPhoneRows(number))) !== null;
}

/**
 * Permission given on the form or noted by the admin, on a number already
 * saved. A number that texted STOP stays stopped and answers "stopped".
 */
export async function grantSms(
  number: string,
  source: Extract<SmsConsentSource, "contact_form" | "admin">
): Promise<"granted" | "stopped"> {
  const rows = await findPhoneRows(number);
  const stoppedAt = await stoppedSince(number, rows);
  if (stoppedAt) {
    // A number deleted and added again: the panel shows why it cannot be texted
    await prisma.contactPhone.updateMany({
      where: { id: ids(rows), smsConsent: { not: "stopped" } },
      data: { smsConsent: "stopped", smsConsentAt: stoppedAt, smsConsentSource: "stop_sms" },
    });
    return "stopped";
  }
  // Only from "none": a STOP that arrives meanwhile wins, and a permission
  // that already exists keeps its first date and origin
  await prisma.contactPhone.updateMany({
    where: { id: ids(rows), smsConsent: "none" },
    data: { smsConsent: "granted", smsConsentAt: new Date(), smsConsentSource: source },
  });
  return "granted";
}

/** The admin takes the permission back (asked by email or phone). Never undoes a STOP */
export async function withdrawSms(number: string) {
  const rows = await findPhoneRows(number);
  await prisma.contactPhone.updateMany({
    where: { id: ids(rows), smsConsent: "granted" },
    data: { smsConsent: "none", smsConsentAt: new Date(), smsConsentSource: "admin" },
  });
}

/** The numbers a campaign texts: with permission, valid, once each */
export async function getSmsRecipients(): Promise<string[]> {
  const rows = await prisma.contactPhone.findMany({
    where: { smsConsent: { in: ["granted", "stopped"] } },
    select: { phone: true, smsConsent: true },
  });
  const numbers = (consent: string) =>
    rows.filter((row) => row.smsConsent === consent).flatMap((row) => toE164(row.phone) ?? []);
  const stopped = new Set(numbers("stopped"));
  return [...new Set(numbers("granted"))].filter((number) => !stopped.has(number));
}
