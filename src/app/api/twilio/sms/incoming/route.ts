// API Route to handle incoming SMS messages from Twilio
// Twilio will POST to this endpoint when someone sends an SMS to your number

import { reportError } from "@/lib/reportError";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import twilio from "twilio";
import { readTwilioForm, validateTwilioSignature, forbiddenTwilioSmsResponse } from "@/lib/twilioAuth";
import { sendNewLeadNotification } from "@/lib/email/senders/sendNewLeadNotification";
import { sendInboundSmsNotification } from "@/lib/email/senders/sendAdminPhoneNotification";
import { smsCommand, type SmsCommand } from "@/lib/sms/keywords";
import { findPhoneRows, startSms, stopSms } from "@/lib/sms/consent";
import { toE164 } from "@/lib/phone";
import * as Sentry from "@sentry/nextjs";
import { rateLimiters } from "@/lib/rateLimit";

export async function POST(request: NextRequest) {
  try {
    const formData = await readTwilioForm(request);

    // Convert FormData to object for signature validation
    const params: Record<string, string> = {};
    formData.forEach((value, key) => {
      params[key] = value.toString();
    });

    // Validate Twilio signature
    const isValid = await validateTwilioSignature(request, params);
    if (!isValid) {
      return forbiddenTwilioSmsResponse();
    }

    // Extract Twilio parameters
    const from = formData.get("From")?.toString() ?? ""; // User's phone number
    // Kept as typed: the log and the admin's email show the real message
    const text = formData.get("Body")?.toString().trim() ?? "";
    const messageSid = formData.get("MessageSid")?.toString();
    const command = smsCommand(text);

    // Initialize TwiML response
    const twiml = new twilio.twiml.MessagingResponse();

    // Twilio sends E.164; a short code is not a phone number and stays as it is
    const normalizedPhone = toE164(from) ?? from;

    // Handle different commands
    switch (command) {
      case "OPT_IN":
        await handleOptIn(normalizedPhone);
        twiml.message(
          "RC Web Solutions: You are now subscribed to marketing updates about our web development services. For help reply HELP. To opt-out reply STOP. Msg&data rates may apply."
        );
        break;

      case "OPT_OUT":
        await handleOptOut(normalizedPhone);
        // Twilio automatically handles STOP, but we log it
        twiml.message(
          "RC Web Solutions: You have been unsubscribed. You will not receive any more texts from us. Reply START to resubscribe."
        );
        break;

      case "HELP":
        twiml.message(
          "RC Web Solutions - Professional web development services. Reply START to subscribe to updates or STOP to unsubscribe. Questions? Call (346) 375-7534 or visit rcweb.dev"
        );
        break;

      default:
        // A real message (a customer asking something): the admin must see it
        await forwardToAdmin(normalizedPhone, text);
        twiml.message(
          "RC Web Solutions: Thanks for your message! Reply START to subscribe, STOP to unsubscribe, or HELP for more info. Call us at (346) 375-7534"
        );
        break;
    }

    // Log the interaction
    await logSmsInteraction(normalizedPhone, text, command, messageSid);

    // Return TwiML response
    return new NextResponse(twiml.toString(), {
      status: 200,
      headers: {
        "Content-Type": "text/xml",
      },
    });
  } catch (error) {
    reportError("Error processing incoming SMS", error, { tags: { feature: "twilio-sms" } });

    // Return error response in TwiML format
    const twiml = new twilio.twiml.MessagingResponse();
    twiml.message("We're sorry, there was an error processing your request. Please try again later or call (346) 375-7534");

    return new NextResponse(twiml.toString(), {
      status: 200, // Always return 200 to Twilio to prevent retries
      headers: {
        "Content-Type": "text/xml",
      },
    });
  }
}

/**
 * START: this number, and only it, can be texted. The email consent of the
 * contact does not change.
 */
async function handleOptIn(phoneNumber: string) {
  const rows = await findPhoneRows(phoneNumber);

  if (rows.length > 0) {
    await startSms(rows);
    // A number that once texted STOP was saved under that label
    for (const { contactId, contact } of rows) {
      if (!contact.name.startsWith("SMS Unsubscribed")) continue;
      await prisma.contact.update({
        where: { id: contactId },
        data: { name: contact.name.replace("SMS Unsubscribed", "SMS Subscriber") },
      });
    }
    return;
  }

  const name = `SMS Subscriber ${phoneNumber.slice(-4)}`;
  await prisma.contact.create({
    data: {
      name,
      source: "sms_opt_in",
      phones: {
        create: {
          phone: phoneNumber,
          type: "mobile",
          smsConsent: "granted",
          smsConsentAt: new Date(),
          smsConsentSource: "start_sms",
        },
      },
    },
  });
  sendNewLeadNotification({ leadName: name, leadPhone: phoneNumber, source: "sms_opt_in" }).catch(console.error);
}

/** STOP: no more texts to this number. The contact keeps its email consent */
async function handleOptOut(phoneNumber: string) {
  const rows = await findPhoneRows(phoneNumber);

  if (rows.length > 0) {
    await stopSms(rows, "stop_sms");
    return;
  }

  // Saved so that nobody texts it later
  await prisma.contact.create({
    data: {
      name: `SMS Unsubscribed ${phoneNumber.slice(-4)}`,
      source: "sms_opt_out",
      phones: {
        create: {
          phone: phoneNumber,
          type: "mobile",
          smsConsent: "stopped",
          smsConsentAt: new Date(),
          smsConsentSource: "stop_sms",
        },
      },
    },
  });
}

/**
 * Emails the admin a text that is not a keyword, at most 5 an hour per number
 */
async function forwardToAdmin(phoneNumber: string, text: string) {
  if (!text) return;
  try {
    const { success } = await rateLimiters.inboundSms.limit(phoneNumber);
    if (!success) return;
    const [known] = await findPhoneRows(phoneNumber);
    const sent = await sendInboundSmsNotification({
      from: phoneNumber,
      text,
      contactName: known?.contact.name,
    });
    if (!sent.success) {
      Sentry.captureMessage(`Inbound SMS not forwarded: ${sent.error}`, {
        level: "error",
        tags: { feature: "twilio-sms" },
      });
    }
  } catch (error) {
    // The text is in SmsLog either way; the reply to the sender must still go out
    Sentry.captureException(error, { tags: { feature: "twilio-sms" } });
  }
}

/**
 * Log SMS interaction for tracking
 */
async function logSmsInteraction(
  phoneNumber: string,
  message: string,
  command: SmsCommand | null,
  twilioSid?: string
) {
  try {
    await prisma.smsLog.create({
      data: {
        phoneNumber,
        message,
        direction: "received",
        command,
        twilioSid,
        status: "received",
      },
    });
  } catch (error) {
    reportError("Error logging SMS interaction", error, { tags: { feature: "twilio-sms" } });
    // Don't throw - logging shouldn't break the flow
  }
}

// Handle GET requests (for debugging)
export async function GET() {
  return NextResponse.json({
    message: "Twilio SMS Webhook Endpoint",
    status: "active",
    supportedCommands: ["START", "STOP", "HELP"],
  });
}
