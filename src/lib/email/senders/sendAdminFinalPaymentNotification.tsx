// src/lib/email/senders/sendAdminFinalPaymentNotification.tsx

import { reportError } from "@/lib/reportError";
import { Resend } from "resend";
import { sendCountedEmail } from "@/lib/sendEmailWithQuota";
import { render } from "@react-email/components";
import { AdminNotificationEmail } from "../templates";
import { ADMIN_EMAIL } from "../adminEmail";

export interface AdminFinalPaymentNotificationParams {
  projectCode: string;
  customerName: string;
  customerEmail: string;
  planName: string;
  finalPaymentAmount: number;
  totalAmount: number;
}

export async function sendAdminFinalPaymentNotification(
  resend: Resend,
  params: AdminFinalPaymentNotificationParams
): Promise<{ success: boolean; error?: string }> {
  const {
    projectCode,
    customerName,
    customerEmail,
    planName,
    finalPaymentAmount,
    totalAmount,
  } = params;

  try {
    const html = await render(
      <AdminNotificationEmail
        type="final_payment"
        customerName={customerName}
        customerEmail={customerEmail}
        planName={planName}
        amount={finalPaymentAmount}
        projectCode={projectCode}
        totalAmount={totalAmount}
      />
    );

    const { error: sendError } = await sendCountedEmail(resend, {
      from: "RC Web Solutions <no-reply@rcweb.dev>",
      to: ADMIN_EMAIL,
      subject: `Final Payment Received - ${planName} - ${projectCode}`,
      html,
    });
    if (sendError) throw new Error(sendError.message);

    return { success: true };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    reportError("Error sending admin final payment notification", error, { tags: { feature: "email" } });
    return { success: false, error: errorMessage };
  }
}
