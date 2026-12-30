import { Resend } from "resend";
import { reportError } from "@/lib/reportError";
import { countEmails, releaseEmailQuota } from "./emailQuota";

type EmailOptions = Parameters<Resend["emails"]["send"]>[0];
type SendResponse = Awaited<ReturnType<Resend["emails"]["send"]>>;

let client: Resend | undefined;

/** The counter only informs the campaigns: its failures never reach the email */
async function withoutBreakingTheEmail(work: () => Promise<void>): Promise<boolean> {
  try {
    await work();
    return true;
  } catch (error) {
    reportError("The daily email counter failed", error, { tags: { feature: "email" } });
    return false;
  }
}

/**
 * The one way to send a transactional email. Every email shares Resend's daily
 * limit with the campaigns, so each one is counted; but it is always attempted,
 * even when our counter says the day is full or cannot be reached. Resend has
 * the last word.
 *
 * It is counted before it goes out, so a campaign working at the same moment
 * does not take its place, and given back only when Resend refuses it: after a
 * network failure it may have left, and counting one too many is the safe side.
 *
 * Answers like `resend.emails.send`: a refusal comes in `error`, not thrown.
 */
export async function sendCountedEmail(resend: Resend, email: EmailOptions): Promise<SendResponse> {
  // Resend counts one email per recipient
  const emails = [email.to, email.cc, email.bcc].flat().filter(Boolean).length;
  const counted = await withoutBreakingTheEmail(() => countEmails(emails));

  const response = await resend.emails.send(email);

  const status = response.error?.statusCode;
  if (counted && status && status >= 400 && status < 500) {
    await withoutBreakingTheEmail(() => releaseEmailQuota(emails));
  }
  return response;
}

/** `sendCountedEmail` with its own client and the answer our senders give; never throws */
export async function sendEmailWithQuota(email: EmailOptions): Promise<{ success: boolean; error?: string }> {
  try {
    client ??= new Resend(process.env.RESEND_API_KEY!);
    const { error } = await sendCountedEmail(client, email);
    return error ? { success: false, error: error.message } : { success: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Unknown error" };
  }
}
