/**
 * Twilio Voice Dial Status Webhook
 * Handles what happens after attempting to forward the call
 */

import { reportError } from "@/lib/reportError";
import { NextRequest, NextResponse } from "next/server";
import twilio from "twilio";
import { readTwilioForm, validateTwilioSignature, forbiddenTwilioResponse } from "@/lib/twilioAuth";

const VoiceResponse = twilio.twiml.VoiceResponse;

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
      return forbiddenTwilioResponse();
    }

    const dialCallStatus = formData.get("DialCallStatus");

    const twiml = new VoiceResponse();

    // <Record> without an action posts back here once the caller has left
    // the message: thank them and hang up
    if (formData.get("RecordingUrl")) {
      twiml.say({ voice: "Polly.Joanna", language: "en-US" }, "Thank you for your message. Goodbye.");
      twiml.hangup();
      return new NextResponse(twiml.toString(), {
        status: 200,
        headers: { "Content-Type": "text/xml" },
      });
    }

    // The recording callback does not carry the caller's number: pass it along
    const caller = formData.get("From")?.toString() ?? "";
    const recordingCallback = caller
      ? `/api/twilio/voice/recording?from=${encodeURIComponent(caller)}`
      : "/api/twilio/voice/recording";

    // Answered: the conversation is over, hang up
    if (dialCallStatus === "completed" || dialCallStatus === "answered") {
      twiml.hangup();
    }
    // Anything else goes to voicemail: busy, no-answer, failed, canceled, and
    // the redirect from /voice when no forwarding number is set (no status)
    else {
      // Play voicemail greeting
      twiml.say(
        {
          voice: "Polly.Joanna",
          language: "en-US",
        },
        "Hi, you've reached Randy Caballero with RC Web Solutions. I'm currently unavailable. Please leave your name, number, and a brief message, and I'll get back to you within a few hours. Thanks!"
      );

      // Record the voicemail
      twiml.record({
        maxLength: 120, // Max 2 minutes
        timeout: 5, // Stop recording after 5 seconds of silence
        transcribe: true, // Get transcription of the voicemail
        transcribeCallback: "/api/twilio/voice/transcription",
        recordingStatusCallback: recordingCallback,
        playBeep: true, // Play beep before recording
      });

      // After recording, say goodbye
      twiml.say(
        {
          voice: "Polly.Joanna",
          language: "en-US",
        },
        "Thank you for your message. Goodbye."
      );
    }

    return new NextResponse(twiml.toString(), {
      status: 200,
      headers: {
        "Content-Type": "text/xml",
      },
    });
  } catch (error) {
    reportError("Error in dial status webhook", error, { tags: { feature: "twilio-voice" } });

    const errorTwiml = new VoiceResponse();
    errorTwiml.say("An error occurred. Goodbye.");

    return new NextResponse(errorTwiml.toString(), {
      status: 500,
      headers: {
        "Content-Type": "text/xml",
      },
    });
  }
}

export async function GET() {
  return NextResponse.json({
    message: "Dial status webhook is active",
  });
}
