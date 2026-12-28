"use server";

import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import twilio from "twilio";
import { deleteFailedPhonesAction } from "@/actions/contacts/deleteFailedPhonesAction";
import { requireAdmin } from "@/lib/authGuard";
import { isBadRecipientError } from "@/lib/sms/twilioErrors";
import { z } from "zod";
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

export interface SmsActionResponse {
  success: boolean;
  message: string;
  sentCount?: number;
  failedCount?: number;
}

/**
 * Check if current time is within allowed hours for sending SMS
 * Allowed: 9 AM - 8 PM Central Time (Houston, TX)
 */
function isWithinAllowedHours(): { allowed: boolean; message?: string } {
  // Get current time in Houston/Central Time Zone
  const now = new Date();

  // Get hour in Houston/Central Time Zone using Intl (more reliable)
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    hour: "numeric",
    hour12: false,
  });

  const houstonHour = parseInt(formatter.format(now));

  // Allow sending between 9 AM and 8 PM Central Time
  if (houstonHour < 9 || houstonHour >= 20) {
    const timeFormatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Chicago",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });

    return {
      allowed: false,
      message: `SMS campaigns can only be sent between 9:00 AM and 8:00 PM Central Time. Current Houston time: ${timeFormatter.format(now)}`,
    };
  }

  return { allowed: true };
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

    // 1. Only between 9 AM and 8 PM in Houston (the test send goes to our own numbers).
    // There is no override: a request cannot ask the server to skip it
    if (!testMode) {
      const timeCheck = isWithinAllowedHours();
      if (!timeCheck.allowed) {
        return {
          success: false,
          message: timeCheck.message!,
        };
      }
    }

    // 2. Obtener contactos con consentimiento y teléfonos
    const contactsWithPhone = await prisma.contact.findMany({
      where: {
        marketingConsent: true,
        phones: {
          some: {}, // Solo contactos con al menos un teléfono
        },
      },
      select: {
        name: true,
        phones: {
          select: {
            phone: true,
          },
        },
      },
    });

    if (contactsWithPhone.length === 0) {
      return {
        success: false,
        message: "No contacts with phone numbers and marketing consent found.",
      };
    }

    // 2. Preparar lista de mensajes
    const smsToSend = contactsWithPhone.flatMap((contact) =>
      contact.phones.map((phone) => ({
        to: phone.phone.startsWith("+") ? phone.phone : `+1${phone.phone}`,
        body: messageContent,
        name: contact.name,
      }))
    );

    if (smsToSend.length === 0) {
      return { success: false, message: "No valid phone numbers to send." };
    }

    // 4. Modo de prueba - enviar a los números de SMS_TEST_NUMBERS (E.164, separados por comas)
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

    // 3. Crear registro de campaña (solo cuando de verdad se va a enviar)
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

    // 5. Crear registro de campaña (solo una petición a la vez) y envío masivo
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

    for (const sms of smsToSend) {
      try {
        const messageParams: {
          body: string;
          to: string;
          messagingServiceSid?: string;
          from?: string;
        } = {
          body: sms.body,
          to: sms.to,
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
          errors.push(`${sms.to}: ${message.errorMessage || "Failed to deliver"}`);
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

        console.error(`❌ Failed to send SMS to ${sms.to}:`);
        console.error(`  - Error: ${errorMessage}`);
        console.error(`  - Code: ${errorCode}`);

        // Provide specific error messages for common Twilio errors
        if (errorCode === 21608) {
          errors.push(`${sms.to}: Unverified number (upgrade Twilio account required)`);
        } else if (errorCode === 21211) {
          errors.push(`${sms.to}: Invalid phone number format`);
        } else if (errorCode === 21606) {
          errors.push(`${sms.to}: Phone number is not SMS capable`);
        } else if (errorCode === 21614) {
          errors.push(`${sms.to}: Invalid 'To' phone number`);
        } else if (errorCode === 21408) {
          errors.push(`${sms.to}: Permission to send SMS has not been enabled`);
        } else if (errorCode === TWILIO_OPTED_OUT) {
          errors.push(`${sms.to}: Replied STOP to our number (marked as unsubscribed)`);
          optedOutPhones.push(sms.to);
        } else if (errorCode === 30034) {
          errors.push(`${sms.to}: Message blocked by carrier (number may have blocked you or opted out)`);
        } else if (errorCode === 30007) {
          errors.push(`${sms.to}: Message filtered as spam by carrier`);
        } else if (errorCode === 30006) {
          errors.push(`${sms.to}: Landline or unreachable carrier`);
        } else {
          errors.push(`${sms.to}: ${errorMessage} (Code: ${errorCode})`);
        }

        // Only a number Twilio rejects as invalid is removed; an outage or
        // bad credentials must not wipe the customers' phones
        if (isBadRecipientError(errorCode)) {
          failedPhones.push(sms.to);
        }
        failedCount++;
      }
    }

    // 6. Actualizar registro de campaña
    await prisma.smsCampaign.update({
      where: { id: smsCampaign.id },
      data: { smsSent: successCount },
    });

    // 7. A number Twilio blocks because its owner texted STOP stops getting
    // campaigns here too, even when the STOP never reached our webhook
    if (optedOutPhones.length > 0) {
      const stored = optedOutPhones.flatMap((phone) => [phone, phone.replace(/^\+1/, "")]);
      await prisma.contact.updateMany({
        where: { phones: { some: { phone: { in: stored } } } },
        data: { marketingConsent: false },
      });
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
