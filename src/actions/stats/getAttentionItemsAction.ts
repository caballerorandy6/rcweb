"use server";

import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";
import { undeliveredInvoicesWhere } from "@/lib/invoice/emailState";
import { STUCK_QUOTES_WHERE } from "@/lib/quote/quoteStatus";

/** How many rows each group shows on the dashboard; the count is the real total */
const PREVIEW = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface AttentionItems {
  /** Contacts still in NEW: nobody has replied yet */
  newLeads: {
    count: number;
    items: { id: string; name: string; createdAt: Date }[];
  };
  /** Sent quotes the customer has not accepted, soonest deadline first (expired included) */
  openQuotes: {
    count: number;
    items: {
      id: string;
      quoteNumber: string;
      name: string;
      totalAmount: number;
      expiresAt: Date;
      /** The customer chose Zelle: the admin has to confirm the deposit */
      zelleRequestedAt: Date | null;
    }[];
  };
  /** Projects marked ready whose final 50 % is still unpaid */
  readyForPayment: {
    count: number;
    items: { id: string; name: string; planName: string; totalAmount: number }[];
  };
  /** Charges a bank is asking back: the admin has to answer in Stripe before the deadline */
  openDisputes: {
    count: number;
    items: {
      id: string;
      kind: "deposit" | "final";
      amount: number;
      project: { id: string; name: string };
    }[];
  };
  /** Invoices that never reached the customer's email */
  undeliveredInvoices: {
    count: number;
    items: { id: string; invoiceNumber: string; customerName: string; projectId: string }[];
  };
  /** Refunds made by hand whose tax Stripe Tax still counts as collected */
  refundsWithTax: {
    count: number;
    items: { id: string; amount: number; payment: { project: { id: string; name: string } } }[];
  };
  /** Accepted quotes without a project: recording the deposit was interrupted */
  stuckQuotes: {
    count: number;
    items: { id: string; quoteNumber: string; name: string }[];
  };
  /** Active maintenance plans whose onboarding (monitor, backups, access) is not done */
  pendingOnboarding: {
    count: number;
    items: { id: string; name: string; createdAt: Date }[];
  };
  /** Maintenance reports drafted by the cron and not sent yet, oldest month first */
  draftReports: {
    count: number;
    items: { id: string; month: Date; subscription: { id: string; name: string } }[];
  };
  /** Unfinished milestones past their due date */
  overdueMilestones: {
    count: number;
    items: {
      id: string;
      title: string;
      dueDate: Date;
      project: { id: string; name: string };
    }[];
  };
}

/**
 * What is waiting on the admin right now. Everything is derived from existing
 * rows (no flags to keep in sync): a lead is "new" until its status changes, a
 * quote is "open" while sent, a project waits while ready_for_payment, a
 * milestone is overdue while unfinished past its due date, a maintenance plan
 * waits while active without onboardingAt, a report while it is a draft.
 */
export async function getAttentionItemsAction(): Promise<AttentionItems> {
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) {
    throw new Error(authCheck.error);
  }

  const now = new Date();
  // Quotes that lapsed more than a month ago are stale, not actionable
  const quoteFloor = new Date(now.getTime() - 30 * DAY_MS);

  const newLeadsWhere = { leadStatus: "NEW" as const };
  const openQuotesWhere = {
    status: "sent" as const,
    expiresAt: { gte: quoteFloor },
  };
  const readyWhere = { status: "ready_for_payment" as const };
  const disputedWhere = { disputeStatus: "open" as const };
  const undeliveredWhere = undeliveredInvoicesWhere(now);
  const refundsWithTaxWhere = {
    stripeTaxReversalId: null,
    payment: { stripeTaxTransactionId: { not: null } },
  };
  const onboardingWhere = { status: "active" as const, onboardingAt: null };
  const draftReportsWhere = { status: "draft" as const };
  const overdueWhere = {
    status: { not: "completed" as const },
    dueDate: { lt: now },
  };

  const [
    newLeads,
    newLeadsCount,
    openQuotes,
    openQuotesCount,
    ready,
    readyCount,
    disputed,
    disputedCount,
    overdue,
    overdueCount,
    onboarding,
    onboardingCount,
    draftReports,
    draftReportsCount,
    undelivered,
    undeliveredCount,
    refundsWithTax,
    refundsWithTaxCount,
    stuckQuotes,
    stuckQuotesCount,
  ] = await Promise.all([
    prisma.contact.findMany({
      where: newLeadsWhere,
      orderBy: { createdAt: "desc" },
      take: PREVIEW,
      select: { id: true, name: true, createdAt: true },
    }),
    prisma.contact.count({ where: newLeadsWhere }),
    prisma.quote.findMany({
      where: openQuotesWhere,
      orderBy: { expiresAt: "asc" },
      take: PREVIEW,
      select: {
        id: true,
        quoteNumber: true,
        name: true,
        totalAmount: true,
        expiresAt: true,
        zelleRequestedAt: true,
      },
    }),
    prisma.quote.count({ where: openQuotesWhere }),
    prisma.project.findMany({
      where: readyWhere,
      orderBy: { updatedAt: "asc" },
      take: PREVIEW,
      select: { id: true, name: true, planName: true, totalAmount: true },
    }),
    prisma.project.count({ where: readyWhere }),
    prisma.payment.findMany({
      where: disputedWhere,
      orderBy: { updatedAt: "asc" },
      take: PREVIEW,
      select: {
        id: true,
        kind: true,
        amount: true,
        project: { select: { id: true, name: true } },
      },
    }),
    prisma.payment.count({ where: disputedWhere }),
    prisma.milestone.findMany({
      where: overdueWhere,
      orderBy: { dueDate: "asc" },
      take: PREVIEW,
      select: {
        id: true,
        title: true,
        dueDate: true,
        project: { select: { id: true, name: true } },
      },
    }),
    prisma.milestone.count({ where: overdueWhere }),
    prisma.subscription.findMany({
      where: onboardingWhere,
      orderBy: { createdAt: "asc" },
      take: PREVIEW,
      select: { id: true, name: true, createdAt: true },
    }),
    prisma.subscription.count({ where: onboardingWhere }),
    prisma.maintenanceReport.findMany({
      where: draftReportsWhere,
      orderBy: { month: "asc" },
      take: PREVIEW,
      select: {
        id: true,
        month: true,
        subscription: { select: { id: true, name: true } },
      },
    }),
    prisma.maintenanceReport.count({ where: draftReportsWhere }),
    prisma.invoice.findMany({
      where: undeliveredWhere,
      orderBy: { issueDate: "asc" },
      take: PREVIEW,
      select: { id: true, invoiceNumber: true, customerName: true, projectId: true },
    }),
    prisma.invoice.count({ where: undeliveredWhere }),
    prisma.manualRefund.findMany({
      where: refundsWithTaxWhere,
      orderBy: { createdAt: "asc" },
      take: PREVIEW,
      select: { id: true, amount: true, payment: { select: { project: { select: { id: true, name: true } } } } },
    }),
    prisma.manualRefund.count({ where: refundsWithTaxWhere }),
    prisma.quote.findMany({
      where: STUCK_QUOTES_WHERE,
      orderBy: { updatedAt: "asc" },
      take: PREVIEW,
      select: { id: true, quoteNumber: true, name: true },
    }),
    prisma.quote.count({ where: STUCK_QUOTES_WHERE }),
  ]);

  return {
    newLeads: { count: newLeadsCount, items: newLeads },
    openQuotes: {
      count: openQuotesCount,
      // expiresAt is set whenever status is sent; the filter guarantees it
      items: openQuotes.flatMap((q) =>
        q.expiresAt ? [{ ...q, expiresAt: q.expiresAt }] : []
      ),
    },
    readyForPayment: { count: readyCount, items: ready },
    openDisputes: { count: disputedCount, items: disputed },
    undeliveredInvoices: { count: undeliveredCount, items: undelivered },
    refundsWithTax: { count: refundsWithTaxCount, items: refundsWithTax },
    stuckQuotes: { count: stuckQuotesCount, items: stuckQuotes },
    pendingOnboarding: { count: onboardingCount, items: onboarding },
    draftReports: { count: draftReportsCount, items: draftReports },
    overdueMilestones: {
      count: overdueCount,
      items: overdue.flatMap((m) =>
        m.dueDate ? [{ ...m, dueDate: m.dueDate }] : []
      ),
    },
  };
}
