import { Resend } from "resend";
import { checkAndReserveEmailQuota, releaseEmailQuota } from "./emailQuota";

const resend = new Resend(process.env.RESEND_API_KEY!);

export interface EmailOptions {
  from: string;
  to: string | string[];
  subject: string;
  html: string;
  replyTo?: string;
}

/**
 * Sends one email counted against the daily quota. When the quota is gone the
 * email is not sent and the answer says so: a caller must never take a
 * dropped email for a delivered one.
 */
export async function sendEmailWithQuota(
  options: EmailOptions
): Promise<{ success: boolean; error?: string }> {
  const quotaCheck = await checkAndReserveEmailQuota(1);

  if (!quotaCheck.canSend) {
    console.warn(`⚠️ Email quota exceeded: ${quotaCheck.message}`);
    return { success: false, error: quotaCheck.message };
  }

  try {
    const { error } = await resend.emails.send(options);

    if (error) {
      await releaseEmailQuota(1);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (error) {
    await releaseEmailQuota(1);
    const message = error instanceof Error ? error.message : "Unknown error";
    return { success: false, error: message };
  }
}
