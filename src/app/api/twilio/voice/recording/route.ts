/**
 * Twilio Voice Recording Webhook
 * Receives voicemail recordings and emails the admin
 */

import { NextRequest, NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { readTwilioForm, validateTwilioSignature } from "@/lib/twilioAuth";
import { sendVoicemailNotification } from "@/lib/email/senders/sendAdminPhoneNotification";

const field = (form: FormData, key: string) => form.get(key)?.toString() ?? "";

export async function POST(request: NextRequest) {
  try {
    const formData = await readTwilioForm(request);

    const params: Record<string, string> = {};
    formData.forEach((value, key) => {
      params[key] = value.toString();
    });

    if (!(await validateTwilioSignature(request, params))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    // Twilio also calls back for a recording that failed or was deleted
    const status = field(formData, "RecordingStatus");
    if (status && status !== "completed") {
      return NextResponse.json({ success: true, skipped: status });
    }

    const sent = await sendVoicemailNotification({
      // Twilio's recording callback has no From; the dial step puts it in the URL
      from: field(formData, "From") || request.nextUrl.searchParams.get("from") || "",
      to: field(formData, "To"),
      durationSeconds: field(formData, "RecordingDuration"),
      recordingUrl: field(formData, "RecordingUrl"),
      recordingSid: field(formData, "RecordingSid"),
      callSid: field(formData, "CallSid"),
    });
    if (!sent.success) {
      // A voicemail nobody hears about is a lost customer: make it visible
      throw new Error(`Voicemail email not sent: ${sent.error}`);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error handling voicemail recording:", error);
    Sentry.captureException(error, { tags: { feature: "twilio-voicemail" } });
    return NextResponse.json({ success: false, error: "Failed to process voicemail" }, { status: 500 });
  }
}
