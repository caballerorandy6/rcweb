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

    // Normalize phone number to E.164 format
    const normalizedPhone = from.startsWith("+") ? from : `+1${from}`;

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
          "RC Web Solutions: You have been unsubscribed. You will not receive any more messages from us. Reply START to resubscribe."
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
 * Handle user opting in to SMS marketing
 */
async function handleOptIn(phoneNumber: string) {
  try {
        // Check if contact exists with this phone number
    const existingPhone = await prisma.contactPhone.findFirst({
      where: { phone: phoneNumber },
      include: { contact: true },
    });

    if (existingPhone) {
      // Update existing contact to opt-in
      await prisma.contact.update({
        where: { id: existingPhone.contactId },
        data: {
          marketingConsent: true,
          // A number that once texted STOP was saved under that label
          ...(existingPhone.contact.name.startsWith("SMS Unsubscribed") && {
            name: existingPhone.contact.name.replace("SMS Unsubscribed", "SMS Subscriber"),
          }),
          updatedAt: new Date(),
        },
      });
          } else {
      // Create new contact with opt-in
      await prisma.contact.create({
        data: {
          name: `SMS Subscriber ${phoneNumber.slice(-4)}`,
          marketingConsent: true,
          source: "sms_opt_in",
          phones: {
            create: {
              phone: phoneNumber,
              type: "mobile",
            },
          },
        },
      });

      // Send notification to admin
      sendNewLeadNotification({
        leadName: `SMS Subscriber ${phoneNumber.slice(-4)}`,
        leadPhone: phoneNumber,
        source: "sms_opt_in",
      }).catch(console.error);
    }
  } catch (error) {
    console.error("❌ Error handling opt-in:", error);
    throw error;
  }
}

/**
 * Handle user opting out of SMS marketing
 */
async function handleOptOut(phoneNumber: string) {
  try {
        // Find contact with this phone number
    const existingPhone = await prisma.contactPhone.findFirst({
      where: { phone: phoneNumber },
      include: { contact: true },
    });

    if (existingPhone) {
      // Update contact to opt-out
      await prisma.contact.update({
        where: { id: existingPhone.contactId },
        data: {
          marketingConsent: false,
          updatedAt: new Date(),
        },
      });
          } else {
      // Create contact record with opt-out to prevent future messages
      await prisma.contact.create({
        data: {
          name: `SMS Unsubscribed ${phoneNumber.slice(-4)}`,
          marketingConsent: false,
          source: "sms_opt_out",
          phones: {
            create: {
              phone: phoneNumber,
              type: "mobile",
            },
          },
        },
      });
          }
  } catch (error) {
    console.error("❌ Error handling opt-out:", error);
    throw error;
  }
}

/**
 * Emails the admin a text that is not a keyword, at most 5 an hour per number
 */
async function forwardToAdmin(phoneNumber: string, text: string) {
  if (!text) return;
  try {
    const { success } = await rateLimiters.inboundSms.limit(phoneNumber);
    if (!success) return;
    const known = await prisma.contactPhone.findFirst({
      where: { phone: phoneNumber },
      select: { contact: { select: { name: true } } },
    });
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
