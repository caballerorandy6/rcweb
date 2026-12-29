"use server";

import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import twilio from "twilio";
import { deleteFailedPhonesAction } from "@/actions/contacts/deleteFailedPhonesAction";
import { requireAdmin } from "@/lib/authGuard";
import { isBadRecipientError } from "@/lib/sms/twilioErrors";
import { z } from "zod";
import { findPhoneRows, getSmsRecipients, stopSms } from "@/lib/sms/consent";
import { closedWindowMessage, smsSendWindow } from "@/lib/sms/sendWindow";
import { claimSmsCampaign, TEST_CAMPAIGN_PREFIX } from "@/lib/sms/campaignLock";

// Three SMS segments, the same cap as the textarea
const SmsMessageSchema = z
  .string()
  .trim()
  .min(1, "Please enter a message")
  .max(480, "The message is longer than 3 SMS segments (480 characters)");

// Inicializar cliente Twilio
const twilioClient = twilio(
  process.env.TWILIO_ACCOUNT_SID!,
  process.env.TWILIO_AUTH_TOKEN!
);

const TWILIO_PHONE_NUMBER = process.env.TWILIO_PHONE_NUMBER!;
const TWILIO_MESSAGING_SERVICE_SID = process.env.TWILIO_MESSAGING_SERVICE_SID;

// Twilio refuses to text a number that replied STOP to us
const TWILIO_OPTED_OUT = 21610;

// Twilio advises against a shorter validity period than a few seconds
const MIN_SECONDS_LEFT = 10;

export interface SmsActionResponse {
  success: boolean;
  message: string;
  sentCount?: number;
  failedCount?: number;
}

export const sendSmsCampaignAction = async (
  messageContent: string,
  testMode = false
): Promise<SmsActionResponse> => {
  try {
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, message: authCheck.error };
    }

    const parsedMessage = SmsMessageSchema.safeParse(messageContent);
    if (!parsedMessage.success) {
      return { success: false, message: parsedMessage.error.issues[0].message };
    }
    messageContent = parsedMessage.data;

    // 1. Modo de prueba - enviar a los números de SMS_TEST_NUMBERS (E.164, separados por comas)
    if (testMode) {
      const TEST_NUMBERS = (process.env.SMS_TEST_NUMBERS ?? "")
        .split(",")
        .map((n) => n.trim())
        .filter(Boolean);

      if (TEST_NUMBERS.length === 0) {
        return {
          success: false,
          message: "SMS_TEST_NUMBERS is not configured; add at least one E.164 number to send a test campaign.",
        };
      }

    // Crear registro de campaña (solo cuando de verdad se va a enviar)
    const smsCampaign = await prisma.smsCampaign.create({
      data: {
        name: `${TEST_CAMPAIGN_PREFIX} - ${new Date().toLocaleDateString("en-US")}`,
        sentAt: new Date(),
        smsSent: 0,
      },
    });

      let successCount = 0;
      let failedCount = 0;
      const sentNumbers: string[] = [];
      const errors: string[] = [];

      for (const testNumber of TEST_NUMBERS) {
        try {
          const messageParams: {
            body: string;
            to: string;
            messagingServiceSid?: string;
            from?: string;
          } = {
            body: `[TEST] ${messageContent}`,
            to: testNumber,
          };

          // Use Messaging Service if available (required for A2P 10DLC compliance)
          if (TWILIO_MESSAGING_SERVICE_SID) {
            messageParams.messagingServiceSid = TWILIO_MESSAGING_SERVICE_SID;
          } else {
            messageParams.from = TWILIO_PHONE_NUMBER;
          }

          const message = await twilioClient.messages.create(messageParams);

          // Check if message has delivery issues
          if (message.status === "failed" || message.status === "undelivered") {
            errors.push(`${testNumber}: ${message.errorMessage || "Failed to deliver"}`);
            failedCount++;
          } else {
            sentNumbers.push(`${testNumber} (${message.sid})`);
            successCount++;
          }

          // Pequeña pausa entre mensajes
          await new Promise((resolve) => setTimeout(resolve, 1000));
        } catch (error) {
          console.error("Twilio error:", error);
          const twilioError = error as { message?: string; code?: number };
          const errorMessage = twilioError?.message || "Unknown error";
          const errorCode = twilioError?.code || 0;

          // Handle Twilio errors
          if (errorCode === 21608) {
            errors.push(`${testNumber}: Unverified number (trial account)`);
          } else if (errorCode === 21211) {
            errors.push(`${testNumber}: Invalid phone format`);
          } else if (errorCode === 21606) {
            errors.push(`${testNumber}: Not SMS capable`);
          } else if (errorCode === 30034) {
            errors.push(`${testNumber}: Blocked by carrier`);
          } else {
            errors.push(`${testNumber}: ${errorMessage}`);
          }
          failedCount++;
        }
      }

      // Update campaign
      await prisma.smsCampaign.update({
        where: { id: smsCampaign.id },
        data: { smsSent: successCount },
      });

      if (successCount === 0) {
        return {
          success: false,
          message: `Test SMS failed for all numbers. Errors: ${errors.join(", ")}`,
          sentCount: 0,
          failedCount,
        };
      }

      return {
        success: true,
        message: `Test SMS sent to ${successCount} number(s): ${sentNumbers.join(", ")}${failedCount > 0 ? `. Failed: ${errors.join(", ")}` : ""}`,
        sentCount: successCount,
        failedCount: failedCount > 0 ? failedCount : undefined,
      };
    }

    // 2. Only within the sending hours. There is no override: a request
    // cannot ask the server to skip them
    const window = smsSendWindow(new Date());
    if (!window.open) {
      return { success: false, message: closedWindowMessage(window.opensAt) };
    }

    // 3. Numbers whose owner allowed texts, once each
    const recipients = await getSmsRecipients();
    if (recipients.length === 0) {
      return { success: false, message: "No phone number has permission to receive texts yet." };
    }

    // 4. Crear registro de campaña (solo una petición a la vez) y envío masivo
    const claim = await claimSmsCampaign();
    if (!claim.ok) {
      return { success: false, message: claim.message };
    }
    const smsCampaign = claim.campaign;

    let successCount = 0;
    let failedCount = 0;
    const errors: string[] = [];
    const failedPhones: string[] = [];
    const optedOutPhones: string[] = [];

    let notSent = 0;
    for (const [index, to] of recipients.entries()) {
      // Twilio drops a text still in its queue when the hours end. Close to
      // the end there is no time left to deliver: the rest is not sent
      const secondsLeft = Math.floor((window.closesAt.getTime() - Date.now()) / 1000);
      if (secondsLeft < MIN_SECONDS_LEFT) {
        notSent = recipients.length - index;
        break;
      }

      try {
        const messageParams: {
          body: string;
          to: string;
          messagingServiceSid?: string;
          from?: string;
          validityPeriod: number;
        } = {
          body: messageContent,
          to,
          validityPeriod: secondsLeft,
        };

        // Use Messaging Service if available (required for A2P 10DLC compliance)
        if (TWILIO_MESSAGING_SERVICE_SID) {
          messageParams.messagingServiceSid = TWILIO_MESSAGING_SERVICE_SID;
        } else {
          messageParams.from = TWILIO_PHONE_NUMBER;
        }

        const message = await twilioClient.messages.create(messageParams);

        // Check initial status
        if (message.status === "failed" || message.status === "undelivered") {
          console.error(`  ⚠️ SMS not delivered: ${message.errorMessage || "Unknown reason"}`);
          errors.push(`${to}: ${message.errorMessage || "Failed to deliver"}`);
          failedCount++;
        } else {
          successCount++;
        }

        // Pequeña pausa entre mensajes para evitar límites de rate (100ms)
        await new Promise((resolve) => setTimeout(resolve, 100));
      } catch (error) {
        const twilioError = error as { message?: string; code?: number };
        const errorMessage = twilioError?.message || "Unknown error";
        const errorCode = twilioError?.code || 0;

        console.error(`❌ Failed to send SMS to ${to}:`);
        console.error(`  - Error: ${errorMessage}`);
        console.error(`  - Code: ${errorCode}`);

        // Provide specific error messages for common Twilio errors
        if (errorCode === 21608) {
          errors.push(`${to}: Unverified number (upgrade Twilio account required)`);
        } else if (errorCode === 21211) {
          errors.push(`${to}: Invalid phone number format`);
        } else if (errorCode === 21606) {
          errors.push(`${to}: Phone number is not SMS capable`);
        } else if (errorCode === 21614) {
          errors.push(`${to}: Invalid 'To' phone number`);
        } else if (errorCode === 21408) {
          errors.push(`${to}: Permission to send SMS has not been enabled`);
        } else if (errorCode === TWILIO_OPTED_OUT) {
          errors.push(`${to}: Replied STOP to our number (marked as stopped)`);
          optedOutPhones.push(to);
        } else if (errorCode === 30034) {
          errors.push(`${to}: Message blocked by carrier (number may have blocked you or opted out)`);
        } else if (errorCode === 30007) {
          errors.push(`${to}: Message filtered as spam by carrier`);
        } else if (errorCode === 30006) {
          errors.push(`${to}: Landline or unreachable carrier`);
        } else {
          errors.push(`${to}: ${errorMessage} (Code: ${errorCode})`);
        }

        // Only a number Twilio rejects as invalid is removed; an outage or
        // bad credentials must not wipe the customers' phones
        if (isBadRecipientError(errorCode)) {
          failedPhones.push(to);
        }
        failedCount++;
      }
    }

    // 6. Actualizar registro de campaña
    await prisma.smsCampaign.update({
      where: { id: smsCampaign.id },
      data: { smsSent: successCount },
    });

    // 7. A number Twilio blocks because its owner texted STOP is marked here
    // too, even when the STOP never reached our webhook. Only its texts stop
    for (const number of optedOutPhones) {
      await stopSms(await findPhoneRows(number), "twilio_block");
    }

    // 8. Automatically delete failed phones from contacts
    if (failedPhones.length > 0) {
      await deleteFailedPhonesAction(failedPhones);
    }

    // 9. Preparar mensaje de respuesta
    let responseMessage = `Campaign sent: ${successCount} successful`;
    if (failedCount > 0) {
      responseMessage += `, ${failedCount} failed`;
      if (failedPhones.length > 0) {
        responseMessage += ` (${failedPhones.length} invalid number${failedPhones.length === 1 ? "" : "s"} deleted from contacts)`;
      }
      responseMessage += `. ${errors.slice(0, 3).join("; ")}`;
    }
    if (notSent > 0) {
      responseMessage += `. ${notSent} not sent: the sending hours ended`;
    }

    return {
      success: successCount > 0,
      message: responseMessage,
      sentCount: successCount,
      failedCount: failedCount > 0 ? failedCount : undefined,
    };
  } catch (error) {
    reportError("Error sending SMS campaign", error, { tags: { feature: "campaigns" } });
    const errorObj = error as { message?: string };
    return {
      success: false,
      message: errorObj?.message || "An unexpected error occurred",
    };
  }
};
