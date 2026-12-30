/**
 * Types for project-related data structures
 * Used in both admin and client contexts
 */

import type { Locale } from "@/i18n/routing";
import type {
  DisputeStatus,
  InvoiceStatus,
  InvoiceType,
  LeadStatus,
  PaymentKind,
  PaymentMethod,
  PaymentStatus,
} from "@/generated/prisma/enums";
import { ProjectStatus } from "@/generated/prisma/enums";
import type { InvoiceEmailInfo } from "@/lib/invoice/emailState";
import type { Milestone } from "@/types/milestone";

export { ProjectStatus };

/**
 * Admin project type - simplified version for admin dashboard
 */
export type AdminProject = {
  id: string;
  projectCode: string;
  email: string;
  name: string;
  planName: string;
  totalAmount: number;
  depositPaid: boolean;
  finalPaid: boolean;
  status: ProjectStatus;
  /** ISO string: it crosses the server → client boundary */
  createdAt: string;
};

/** One charge of a 50/50 project as the admin detail page shows it */
export type AdminProjectPayment = {
  id: string;
  kind: PaymentKind;
  /** Cents, before tax */
  amount: number;
  /** Sales tax collected on top, in cents */
  taxAmount: number;
  status: PaymentStatus;
  method: PaymentMethod;
  paidAt: string | null;
  stripeSessionId: string | null;
  /** Cents returned to the customer, tax included; 0 when none */
  refundedAmount: number;
  refundedAt: string | null;
  disputeStatus: DisputeStatus | null;
  /** Cents the admin can still record as returned by hand; 0 for charges paid through Stripe */
  manuallyRefundable: number;
  /** Refunds typed by the admin, oldest first */
  manualRefunds: {
    id: string;
    amount: number;
    refundedOn: string;
    /** The sale is in Stripe Tax and this refund was not taken out of it */
    taxPending: boolean;
  }[];
};

export type AdminProjectInvoice = {
  id: string;
  invoiceNumber: string;
  type: InvoiceType;
  /** Cents */
  total: number;
  status: InvoiceStatus;
  issueDate: string;
  pdfUrl: string | null;
  email: InvoiceEmailInfo;
};

/**
 * Everything the admin sees on /projects/[id]. Serializable (dates as ISO
 * strings): it crosses the server → client boundary.
 */
export type AdminProjectDetail = {
  id: string;
  projectCode: string;
  accessToken: string;
  locale: Locale;
  email: string;
  name: string;
  planName: string;
  /** Cents */
  totalAmount: number;
  status: ProjectStatus;
  createdAt: string;
  updatedAt: string;
  payments: AdminProjectPayment[];
  invoices: AdminProjectInvoice[];
  milestones: Milestone[];
  /** Lead the project is attributed to, when it was linked */
  contact: { id: string; name: string; leadStatus: LeadStatus } | null;
  /** Written quote the project was sold through, if any */
  quote: { id: string; quoteNumber: string } | null;
  termsAcceptedAt: string | null;
  termsVersion: string | null;
  /** A usable billing address is on file (Checkout or the Zelle request); else the admin types one */
  hasBillingAddress: boolean;
};

/**
 * Project status for update operations (excludes pending)
 */
export type UpdateableProjectStatus = Exclude<ProjectStatus, "pending">;

/**
 * Verified project access information
 * Used for final payment verification
 */
/** What the manual final-payment form shows once email + code match */
export type VerifiedProjectAccess = {
  projectCode: string;
  planName: string;
  finalAmount: number;
};

/**
 * What the /payment-success page shows after the deposit is paid.
 * Serializable: it crosses the server → client boundary.
 */
export type PaymentSuccessData = {
  projectCode: string;
  planName: string;
  totalAmount: number;
  depositAmount: number;
  /** Sales tax paid with the deposit, in cents */
  depositTax: number;
  finalAmount: number;
};
