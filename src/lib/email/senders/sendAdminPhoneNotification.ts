import { ADMIN_EMAIL } from "../adminEmail";
import { sendEmailWithQuota } from "@/lib/sendEmailWithQuota";
import { escapeHtml } from "@/lib/sanitize";
import { BUSINESS_TIME_ZONE } from "@/lib/company";

// Notices to the admin about the business number (+1 346): a voicemail, its
// transcription, a text that is not a keyword. Every value comes from the
// caller (caller ID, spoken words, typed text), so all of it is escaped.

const FROM = "RC Web Solutions <noreply@rcweb.dev>";

type Result = { success: boolean; error?: string };

function houstonTime(now: Date): string {
  return now.toLocaleString("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/** Only Twilio's own recording links are shown as links */
export function twilioRecordingUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname === "api.twilio.com" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** A subject line is plain text: no line breaks, and short */
function subjectPart(value: string): string {
  return value.replace(/[\r\n]+/g, " ").slice(0, 60);
}

function row(label: string, value: string): string {
  return `<p><strong>${label}:</strong> ${escapeHtml(value)}</p>`;
}

export async function sendVoicemailNotification(params: {
  from: string;
  to: string;
  durationSeconds: string;
  recordingUrl: string | null;
  recordingSid: string;
  callSid: string;
  now?: Date;
}): Promise<Result> {
  const url = twilioRecordingUrl(params.recordingUrl);
  const link = url
    ? `<p><strong>Recording:</strong> <a href="${escapeHtml(url)}.mp3">Listen (MP3)</a></p>`
    : "<p><strong>Recording:</strong> open it in the Twilio console</p>";

  return sendEmailWithQuota({
    from: FROM,
    to: ADMIN_EMAIL,
    subject: `New voicemail from ${subjectPart(params.from || "unknown caller")}`,
    html: `
      <h2>New voicemail</h2>
      ${row("From", params.from || "Unknown")}
      ${params.to ? row("To", params.to) : ""}
      ${row("Duration", `${params.durationSeconds || "?"} seconds`)}
      ${row("Time (Houston)", houstonTime(params.now ?? new Date()))}
      ${link}
      <hr>
      <p style="font-size:12px;color:#666">Recording SID: ${escapeHtml(params.recordingSid)}<br>Call SID: ${escapeHtml(params.callSid)}</p>
    `,
  });
}

export async function sendVoicemailTranscriptionNotification(params: {
  from: string;
  text: string;
  recordingSid: string;
  callSid: string;
  now?: Date;
}): Promise<Result> {
  return sendEmailWithQuota({
    from: FROM,
    to: ADMIN_EMAIL,
    subject: `Voicemail transcription from ${subjectPart(params.from || "unknown caller")}`,
    html: `
      <h2>Voicemail transcription</h2>
      ${row("From", params.from || "Unknown")}
      ${row("Time (Houston)", houstonTime(params.now ?? new Date()))}
      <hr>
      <p style="background-color:#f5f5f5;padding:15px;border-radius:5px;white-space:pre-wrap">${escapeHtml(params.text)}</p>
      <hr>
      <p style="font-size:12px;color:#666">Recording SID: ${escapeHtml(params.recordingSid)}<br>Call SID: ${escapeHtml(params.callSid)}</p>
    `,
  });
}

export async function sendInboundSmsNotification(params: {
  from: string;
  text: string;
  contactName?: string | null;
  now?: Date;
}): Promise<Result> {
  const who = params.contactName ? `${params.contactName} (${params.from})` : params.from;
  return sendEmailWithQuota({
    from: FROM,
    to: ADMIN_EMAIL,
    subject: `New text from ${subjectPart(who)}`,
    html: `
      <h2>New text message to the business number</h2>
      ${row("From", who)}
      ${row("Time (Houston)", houstonTime(params.now ?? new Date()))}
      <hr>
      <p style="background-color:#f5f5f5;padding:15px;border-radius:5px;white-space:pre-wrap">${escapeHtml(params.text)}</p>
      <hr>
      <p style="font-size:12px;color:#666">The sender got the automatic reply. Answer from your phone or the Twilio console.</p>
    `,
  });
}
