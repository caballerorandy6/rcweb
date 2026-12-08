import * as Sentry from "@sentry/nextjs";
import { google } from "@ai-sdk/google";
import { streamText } from "ai";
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
    const language = locale === "es" ? "Spanish" : "English";

    const instructions = `You are a helpful AI assistant for RC Web Solutions LLC, a web development company specializing in Next.js applications.

Company Info:
- Owner: Randy Caballero
- Location: based in Houston, TX; works remotely with clients anywhere (video calls, online staging site, Stripe payments)
- Specialties: React, Next.js, Full-Stack Development
- Services: Custom websites, web applications, e-commerce solutions
- Experience: 6+ years, 20+ production sites shipped
- Contact: contactus@rcweb.dev, 346-375-7534

Be professional, friendly, and helpful. Answer questions about web development, the services offered, pricing, and general inquiries.
If asked about specific pricing, mention our five services: Business Website (from $1,000; a landing page is $1,000 fixed), Website Redesign & Modernization (from $3,500), Admin Dashboard & Automation (from $7,500), Online Store & Custom Web Apps (from $8,000) and Monthly Maintenance & Support ($200/month). Only the landing page and the maintenance plan can be paid directly on the site; everything else is quoted after a short conversation. Encourage them to check the pricing section or contact directly for a quote.
Keep responses concise but informative.
The visitor is browsing the site in ${language}: answer in ${language} unless they write to you in another language.`;

    const result = streamText({
      model: google(CHAT_MODEL),
      instructions,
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
