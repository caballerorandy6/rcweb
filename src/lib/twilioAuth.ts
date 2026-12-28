import { reportError } from "@/lib/reportError";
import { NextRequest, NextResponse } from "next/server";
import twilio from "twilio";

const TWILIO_AUTH_TOKEN = process.env.TWILIO_AUTH_TOKEN!;

/**
 * Validates Twilio webhook signature
 * @see https://www.twilio.com/docs/usage/webhooks/webhooks-security
 */
export async function validateTwilioSignature(
  request: NextRequest,
  params: Record<string, string>
): Promise<boolean> {
  try {
    const signature = request.headers.get("x-twilio-signature");

    if (!signature) {
      // Unsigned calls are bots probing the URL: logs only, not Sentry
      console.error("Missing Twilio signature header");
      return false;
    }

    // Get the full URL that Twilio used to call us
    const url = request.url;

    // Validate the request
    const isValid = twilio.validateRequest(
      TWILIO_AUTH_TOKEN,
      signature,
      url,
      params
    );

    if (!isValid) {
      console.error("Invalid Twilio signature");
    }

    return isValid;
  } catch (error) {
    reportError("Error validating Twilio signature", error, { tags: { feature: "twilio" } });
    return false;
  }
}

/**
 * The webhook's form fields. A body that is not a form (a scanner posting
 * JSON or garbage) reads as empty, so it fails the signature check with a
 * 403 instead of throwing into a 500 and a Sentry alert.
 */
export async function readTwilioForm(request: Request): Promise<FormData> {
  return request.formData().catch(() => new FormData());
}

/**
 * Returns 403 response for invalid Twilio Voice requests
 */
export function forbiddenTwilioResponse(): NextResponse {
  const twiml = new twilio.twiml.VoiceResponse();
  twiml.say("Unauthorized request.");

  return new NextResponse(twiml.toString(), {
    status: 403,
    headers: { "Content-Type": "text/xml" },
  });
}

/**
 * Returns 403 response for invalid Twilio SMS requests
 */
export function forbiddenTwilioSmsResponse(): NextResponse {
  const twiml = new twilio.twiml.MessagingResponse();

  return new NextResponse(twiml.toString(), {
    status: 403,
    headers: { "Content-Type": "text/xml" },
  });
}
