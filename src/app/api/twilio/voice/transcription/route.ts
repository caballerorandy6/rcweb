/**
 * Twilio Voice Transcription Webhook
 * Receives voicemail transcriptions and emails the admin
 */

import { NextRequest, NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { readTwilioForm, validateTwilioSignature } from "@/lib/twilioAuth";
import { sendVoicemailTranscriptionNotification } from "@/lib/email/senders/sendAdminPhoneNotification";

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

    const text = field(formData, "TranscriptionText").trim();

    // A failed transcription sends nothing: the recording email already went out
    if (field(formData, "TranscriptionStatus") === "completed" && text) {
      const sent = await sendVoicemailTranscriptionNotification({
        from: field(formData, "From"),
        text,
        recordingSid: field(formData, "RecordingSid"),
        callSid: field(formData, "CallSid"),
      });
      if (!sent.success) {
        throw new Error(`Transcription email not sent: ${sent.error}`);
      }
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error handling voicemail transcription:", error);
    Sentry.captureException(error, { tags: { feature: "twilio-voicemail" } });
    return NextResponse.json({ success: false, error: "Failed to process transcription" }, { status: 500 });
  }
}
