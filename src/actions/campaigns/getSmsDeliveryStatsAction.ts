"use server";

import { reportError } from "@/lib/reportError";
import twilio from "twilio";
import type { ActionResult } from "@/types/common";
import { requireAdmin } from "@/lib/authGuard";


export interface SmsDeliveryStats {
  total: number;
  delivered: number;
  sent: number;
  failed: number;
  undelivered: number;
  queued: number;
  accepted: number;
  sending: number;
  canceled: number;
  deliveryRate: number;
  failedMessages: Array<{
    to: string;
    status: string;
    errorCode: number | null;
    errorMessage: string | null;
    dateSent: string;
    sid: string;
  }>;
  errorCodes: Record<number, number>; // errorCode -> count
}

export async function getSmsDeliveryStatsAction(
  hoursAgo: number = 24
): Promise<ActionResult<SmsDeliveryStats>> {
  try {
    // Phone numbers and delivery errors: admin only
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error };
    }

    // Calcular fecha de inicio
    const startDate = new Date();
    startDate.setHours(startDate.getHours() - hoursAgo);

    // Built per call: without the variables the SMS page shows the error
    // instead of failing to load
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    if (!accountSid || !authToken) {
      return { success: false, error: "Twilio is not configured (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN)." };
    }

    // Only what the business sent: texts received from customers are not deliveries
    const messages = (
      await twilio(accountSid, authToken).messages.list({
        dateSentAfter: startDate,
        limit: 2000, // Máximo permitido por Twilio
      })
    ).filter((msg) => msg.direction !== "inbound");

    // Calcular estadísticas
    const stats: SmsDeliveryStats = {
      total: messages.length,
      delivered: 0,
      sent: 0,
      failed: 0,
      undelivered: 0,
      queued: 0,
      accepted: 0,
      sending: 0,
      canceled: 0,
      deliveryRate: 0,
      failedMessages: [],
      errorCodes: {},
    };

    messages.forEach((msg) => {
      switch (msg.status) {
        case "delivered":
          stats.delivered++;
          break;
        case "sent":
          stats.sent++;
          break;
        case "queued":
          stats.queued++;
          break;
        case "accepted":
          stats.accepted++;
          break;
        case "sending":
          stats.sending++;
          break;
        case "canceled":
          stats.canceled++;
          break;
        case "failed":
          stats.failed++;
          stats.failedMessages.push({
            to: msg.to,
            status: msg.status,
            errorCode: msg.errorCode || null,
            errorMessage: msg.errorMessage || null,
            dateSent: msg.dateSent?.toISOString() || "",
            sid: msg.sid,
          });
          // Track error codes
          if (msg.errorCode) {
            stats.errorCodes[msg.errorCode] =
              (stats.errorCodes[msg.errorCode] || 0) + 1;
          }
          break;
        case "undelivered":
          stats.undelivered++;
          stats.failedMessages.push({
            to: msg.to,
            status: msg.status,
            errorCode: msg.errorCode || null,
            errorMessage: msg.errorMessage || null,
            dateSent: msg.dateSent?.toISOString() || "",
            sid: msg.sid,
          });
          // Track error codes
          if (msg.errorCode) {
            stats.errorCodes[msg.errorCode] =
              (stats.errorCodes[msg.errorCode] || 0) + 1;
          }
          break;
      }
    });

    // Calcular tasa de entrega
    if (stats.total > 0) {
      stats.deliveryRate = (stats.delivered / stats.total) * 100;
    }

    return {
      success: true,
      data: stats,
    };
  } catch (error) {
    reportError("Error fetching SMS delivery stats", error, { tags: { feature: "campaigns" } });
    const errorObj = error as { message?: string };
    return {
      success: false,
      error: errorObj?.message || "Failed to fetch delivery stats",
    };
  }
}
