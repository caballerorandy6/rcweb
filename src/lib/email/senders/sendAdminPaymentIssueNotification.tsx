import { reportError } from "@/lib/reportError";
import { Resend } from "resend";
import { sendCountedEmail } from "@/lib/sendEmailWithQuota";
import { render } from "@react-email/components";
import { PaymentIssueAdminEmail, type PaymentIssueAdminEmailProps } from "../templates";
import { ADMIN_EMAIL } from "../adminEmail";

const SUBJECTS: Record<PaymentIssueAdminEmailProps["kind"], string> = {
  refund: "Refund issued",
  dispute_opened: "Payment disputed, response needed",
  dispute_won: "Dispute won",
  dispute_lost: "Dispute lost",
  duplicate_payment: "Charge paid twice, refund needed",
};

/** Tells the admin about a refund, a dispute or a second payment of a project charge, or a refund or dispute of a maintenance plan payment; never throws */
export async function sendAdminPaymentIssueNotification(
  resend: Resend,
  props: PaymentIssueAdminEmailProps
): Promise<{ success: boolean; error?: string }> {
  try {
    const html = await render(<PaymentIssueAdminEmail {...props} />);
    const { error: sendError } = await sendCountedEmail(resend, {
      from: "RC Web Solutions <no-reply@rcweb.dev>",
      to: ADMIN_EMAIL,
      subject: `${SUBJECTS[props.kind]} - ${props.projectCode ?? props.planName} - ${props.customerName}`,
      html,
    });
    if (sendError) throw new Error(sendError.message);
    return { success: true };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    reportError("Error sending payment issue notification", error, { tags: { feature: "email" } });
    return { success: false, error: errorMessage };
  }
}
