"use server";

import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";
import { startOfBusinessWeek } from "@/lib/businessCalendar";

export interface NewLeadsStats {
  thisWeek: number;
  lastWeek: number;
  trend: "up" | "down" | "same";
  percentChange: number;
}

export async function getNewLeadsAction(): Promise<NewLeadsStats> {
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) {
    throw new Error(authCheck.error);
  }

  // Weeks run Sunday to Saturday on the Houston calendar
  const now = new Date();
  const startOfThisWeek = startOfBusinessWeek(now);
  const startOfLastWeek = startOfBusinessWeek(new Date(startOfThisWeek.getTime() - 1));

  const [thisWeek, lastWeek] = await Promise.all([
    prisma.contact.count({
      where: {
        createdAt: { gte: startOfThisWeek },
      },
    }),
    prisma.contact.count({
      where: {
        createdAt: {
          gte: startOfLastWeek,
          lt: startOfThisWeek,
        },
      },
    }),
  ]);

  let trend: "up" | "down" | "same" = "same";
  let percentChange = 0;

  if (lastWeek > 0) {
    percentChange = Math.round(((thisWeek - lastWeek) / lastWeek) * 100);
    if (thisWeek > lastWeek) trend = "up";
    else if (thisWeek < lastWeek) trend = "down";
  } else if (thisWeek > 0) {
    trend = "up";
    percentChange = 100;
  }

  return {
    thisWeek,
    lastWeek,
    trend,
    percentChange,
  };
}
