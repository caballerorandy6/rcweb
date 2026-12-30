import * as Sentry from "@sentry/nextjs";
import { google } from "@ai-sdk/google";
import { streamText } from "ai";
import { buildChatInstructions } from "@/lib/chatPrompt";
import { parseChatRequest } from "@/lib/chatRequest";
import { firstTextOrError } from "@/lib/chatStream";
import { getClientIp, rateLimiters } from "@/lib/rateLimit";

// Gemini API, key in GOOGLE_GENERATIVE_AI_API_KEY. The key belongs to the
// Google project rcweb-chat-free, which has no billing account: Google serves
// it on the free tier and can never charge for it.
const CHAT_MODEL = "gemini-3.5-flash-lite";

// A visitor only sees "try again": without this an outage of the chat
// (expired key, no credits) goes unnoticed
function reportChatError(error: unknown) {
  Sentry.captureException(error, { tags: { feature: "chat" } });
}

function tooManyRequests() {
  return new Response(JSON.stringify({ error: "Too many requests. Please try again later." }), {
    status: 429,
    headers: { "Content-Type": "application/json" },
  });
}

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    if (!(await rateLimiters.chat.limit(ip)).success) return tooManyRequests();

    const chatRequest = parseChatRequest(await req.text());
    if (!chatRequest) {
      return new Response(JSON.stringify({ error: "Invalid chat request" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Only valid requests count against the daily budgets, and the visitor's
    // own budget goes first so one visitor cannot spend everyone's
    if (!(await rateLimiters.chatDaily.limit(ip)).success) return tooManyRequests();
    if (!(await rateLimiters.chatGlobal.limit("all")).success) return tooManyRequests();

    const { messages, locale } = chatRequest;
    const result = streamText({
      model: google(CHAT_MODEL),
      instructions: buildChatInstructions(locale),
      messages,
      temperature: 0.7,
      maxOutputTokens: 500,
      // A support chat needs quick, short answers, not reasoning
      providerOptions: { google: { thinkingConfig: { thinkingLevel: "minimal" } } },
    });

    const reply = await firstTextOrError(result.stream, reportChatError);
    if (!reply.ok) throw reply.error;

    return new Response(reply.stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache",
      },
    });
  } catch (error) {
    reportChatError(error);
    console.error("Chat model error:", error);
    return new Response(
      JSON.stringify({ error: "Error processing chat request" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }
    );
  }
}
