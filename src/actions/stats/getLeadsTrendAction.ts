"use server";

import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";
import {
  buildLeadsTrend,
  LEADS_TREND_PERIODS,
  leadsTrendWindow,
  type LeadsTrendPeriod,
  type LeadTrendPoint,
} from "@/lib/leadsTrend";

export type { LeadTrendPoint } from "@/lib/leadsTrend";

export interface LeadsTrendResult {
  data: LeadTrendPoint[];
  totalLeads: number;
  totalConversions: number;
  conversionRate: number;
  period: LeadsTrendPeriod;
}

/** Leads per day (per week for 90 days) on the Houston calendar */
export async function getLeadsTrendAction(period: LeadsTrendPeriod = "30d"): Promise<LeadsTrendResult> {
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) {
    throw new Error(authCheck.error);
  }
  // The chart's buttons call this action: anything else falls back to 30 days
  const safePeriod = LEADS_TREND_PERIODS.includes(period) ? period : "30d";

  const now = new Date();
  const contacts = await prisma.contact.findMany({
    where: { createdAt: { gte: leadsTrendWindow(safePeriod, now).since } },
    select: { createdAt: true, leadStatus: true },
  });

  const data = buildLeadsTrend(contacts, safePeriod, now);
  const totalLeads = data.reduce((sum, point) => sum + point.leads, 0);
  const totalConversions = data.reduce((sum, point) => sum + point.conversions, 0);

  return {
    data,
    totalLeads,
    totalConversions,
    conversionRate: totalLeads > 0 ? Math.round((totalConversions / totalLeads) * 100) : 0,
    period: safePeriod,
  };
}
