import { reportError } from "@/lib/reportError";
import { Resend } from "resend";
import { sendCountedEmail } from "@/lib/sendEmailWithQuota";
import { render } from "@react-email/components";
import { ZelleRequestAdminEmail, type ZelleRequestAdminEmailProps } from "../templates";
import { ADMIN_EMAIL } from "../adminEmail";

/** Tells the admin a customer chose Zelle for a quote deposit; never throws */
export async function sendAdminZelleRequestNotification(
  resend: Resend,
  props: ZelleRequestAdminEmailProps
): Promise<{ success: boolean; error?: string }> {
  try {
    const html = await render(<ZelleRequestAdminEmail {...props} />);
    const { error: sendError } = await sendCountedEmail(resend, {
      from: "RC Web Solutions <no-reply@rcweb.dev>",
      to: ADMIN_EMAIL,
      subject: `Zelle deposit coming for quote ${props.quoteNumber} - ${props.customerName}`,
      html,
    });
    if (sendError) throw new Error(sendError.message);
    return { success: true };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    reportError("Error sending Zelle request notification", error, { tags: { feature: "email" } });
    return { success: false, error: errorMessage };
  }
}
