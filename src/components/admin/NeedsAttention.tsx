import Link from "next/link";
import type { Route } from "next";
import {
  BellAlertIcon,
  CheckCircleIcon,
  UserPlusIcon,
  ClipboardDocumentListIcon,
  BanknotesIcon,
  EnvelopeIcon,
  FlagIcon,
  ReceiptRefundIcon,
  ShieldExclamationIcon,
  WrenchScrewdriverIcon,
  DocumentChartBarIcon,
} from "@heroicons/react/24/outline";
import { getAttentionItemsAction } from "@/actions/stats/getAttentionItemsAction";
import { ADMIN_ROUTES } from "@/config/adminRoutes";
import {
  daysUntil,
  formatCurrency,
  formatDaysAgo,
  formatDeadline,
} from "@/lib/utils";

type IconComponent = React.ComponentType<React.SVGProps<SVGSVGElement>>;

interface Row {
  key: string;
  href: Route;
  primary: string;
  secondary: string;
  /** Short status at the right; `urgent` paints it red */
  note: string;
  urgent?: boolean;
}

interface Group {
  key: string;
  title: string;
  icon: IconComponent;
  count: number;
  allHref: Route;
  rows: Row[];
  empty: string;
}

const money = (cents: number) => formatCurrency(cents, true);
// MaintenanceReport.month is a calendar day stored at midnight UTC
const reportMonth = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", year: "numeric" });

export default async function NeedsAttention() {
  const data = await getAttentionItemsAction();
  const now = new Date();

  // A chargeback is rare and has a deadline, so its card only shows up while
  // one is open (the grid is laid out for the four everyday groups)
  const disputes: Group[] =
    data.openDisputes.count === 0
      ? []
      : [
          {
            key: "disputes",
            title: "Disputed payments",
            icon: ShieldExclamationIcon,
            count: data.openDisputes.count,
            allHref: ADMIN_ROUTES.projects,
            empty: "",
            rows: data.openDisputes.items.map((p) => ({
              key: p.id,
              href: `${ADMIN_ROUTES.projects}/${p.project.id}` as Route,
              primary: p.project.name,
              secondary: p.kind === "deposit" ? "Deposit" : "Final payment",
              note: `${money(p.amount)} · respond in Stripe`,
              urgent: true,
            })),
          },
        ];

  // Money matters left halfway: each card only shows while there is one
  const invoices: Group[] =
    data.undeliveredInvoices.count === 0
      ? []
      : [
          {
            key: "invoices",
            title: "Invoices not sent",
            icon: EnvelopeIcon,
            count: data.undeliveredInvoices.count,
            allHref: ADMIN_ROUTES.invoices,
            empty: "",
            rows: data.undeliveredInvoices.items.map((i) => ({
              key: i.id,
              href: `${ADMIN_ROUTES.projects}/${i.projectId}` as Route,
              primary: i.customerName,
              secondary: i.invoiceNumber,
              note: "send again",
              urgent: true,
            })),
          },
        ];

  const refundTax: Group[] =
    data.refundsWithTax.count === 0
      ? []
      : [
          {
            key: "refund-tax",
            title: "Tax of refunds",
            icon: ReceiptRefundIcon,
            count: data.refundsWithTax.count,
            allHref: ADMIN_ROUTES.projects,
            empty: "",
            rows: data.refundsWithTax.items.map((r) => ({
              key: r.id,
              href: `${ADMIN_ROUTES.projects}/${r.payment.project.id}` as Route,
              primary: r.payment.project.name,
              secondary: "Stripe Tax still counts it",
              note: `${money(r.amount)} refunded`,
              urgent: true,
            })),
          },
        ];

  const stuckQuotes: Group[] =
    data.stuckQuotes.count === 0
      ? []
      : [
          {
            key: "stuck-quotes",
            title: "Quotes without a project",
            icon: ClipboardDocumentListIcon,
            count: data.stuckQuotes.count,
            allHref: ADMIN_ROUTES.quotes,
            empty: "",
            rows: data.stuckQuotes.items.map((q) => ({
              key: q.id,
              href: `${ADMIN_ROUTES.quotes}/${q.id}` as Route,
              primary: q.name,
              secondary: q.quoteNumber,
              note: "deposit left halfway",
              urgent: true,
            })),
          },
        ];

  // A new maintenance customer is rare too: the card only shows while one is
  // waiting for monitoring, backups and access to be set up
  const onboarding: Group[] =
    data.pendingOnboarding.count === 0
      ? []
      : [
          {
            key: "onboarding",
            title: "Maintenance onboarding",
            icon: WrenchScrewdriverIcon,
            count: data.pendingOnboarding.count,
            allHref: ADMIN_ROUTES.subscriptions,
            empty: "",
            rows: data.pendingOnboarding.items.map((s) => ({
              key: s.id,
              href: `${ADMIN_ROUTES.subscriptions}/${s.id}` as Route,
              primary: s.name,
              secondary: "Monitor, backups and access",
              note: `started ${formatDaysAgo(s.createdAt, now)}`,
              // The customer is paying for monitoring they do not have yet
              urgent: daysUntil(s.createdAt, now) <= -7,
            })),
          },
        ];

  // Drafts only exist for a few days after the cron runs on the 1st
  const reports: Group[] =
    data.draftReports.count === 0
      ? []
      : [
          {
            key: "reports",
            title: "Reports to send",
            icon: DocumentChartBarIcon,
            count: data.draftReports.count,
            allHref: ADMIN_ROUTES.subscriptions,
            empty: "",
            rows: data.draftReports.items.map((r) => ({
              key: r.id,
              href: `${ADMIN_ROUTES.subscriptions}/${r.subscription.id}` as Route,
              primary: r.subscription.name,
              secondary: "Fill in the figures and send",
              note: reportMonth.format(r.month),
              // Customers expect it in the first days of the month
              urgent: now.getTime() - r.month.getTime() > 38 * 24 * 60 * 60 * 1000,
            })),
          },
        ];

  const groups: Group[] = [
    ...disputes,
    ...invoices,
    ...refundTax,
    ...stuckQuotes,
    ...onboarding,
    ...reports,
    {
      key: "leads",
      title: "New leads",
      icon: UserPlusIcon,
      count: data.newLeads.count,
      allHref: ADMIN_ROUTES.contacts,
      empty: "Every lead has been answered",
      rows: data.newLeads.items.map((c) => ({
        key: c.id,
        href: ADMIN_ROUTES.contacts,
        primary: c.name,
        secondary: "",
        note: formatDaysAgo(c.createdAt, now),
        // Two days without a reply is already late for a lead
        urgent: daysUntil(c.createdAt, now) <= -2,
      })),
    },
    {
      key: "quotes",
      title: "Open quotes",
      icon: ClipboardDocumentListIcon,
      count: data.openQuotes.count,
      allHref: ADMIN_ROUTES.quotes,
      empty: "No quote is waiting on the customer",
      rows: data.openQuotes.items.map((q) => {
        const days = daysUntil(q.expiresAt, now);
        return {
          key: q.id,
          href: `${ADMIN_ROUTES.quotes}/${q.id}` as Route,
          primary: q.name,
          secondary: `${q.quoteNumber} · ${money(q.totalAmount)}`,
          note: q.zelleRequestedAt
            ? "Zelle deposit to confirm"
            : days < 0
              ? "expired"
              : formatDeadline(q.expiresAt, now).replace("due", "expires"),
          urgent: q.zelleRequestedAt !== null || days <= 7,
        };
      }),
    },
    {
      key: "payments",
      title: "Final payments",
      icon: BanknotesIcon,
      count: data.readyForPayment.count,
      allHref: ADMIN_ROUTES.projects,
      empty: "No project is waiting for its final payment",
      rows: data.readyForPayment.items.map((p) => ({
        key: p.id,
        href: `${ADMIN_ROUTES.projects}/${p.id}` as Route,
        primary: p.name,
        secondary: p.planName,
        note: `${money(p.totalAmount / 2)} due`,
      })),
    },
    {
      key: "milestones",
      title: "Overdue milestones",
      icon: FlagIcon,
      count: data.overdueMilestones.count,
      allHref: ADMIN_ROUTES.projects,
      empty: "Every milestone is on schedule",
      rows: data.overdueMilestones.items.map((m) => ({
        key: m.id,
        href: `${ADMIN_ROUTES.projects}/${m.project.id}` as Route,
        primary: m.title,
        secondary: m.project.name,
        note: formatDeadline(m.dueDate, now),
        urgent: true,
      })),
    },
  ];

  const total = groups.reduce((sum, g) => sum + g.count, 0);

  return (
    <div className="bg-gray-800/80 rounded-xl p-4 sm:p-6 border border-gray-700/50">
      <div className="flex items-center gap-3 mb-4">
        {total > 0 ? (
          <BellAlertIcon className="w-5 h-5 sm:w-6 sm:h-6 text-gold shrink-0" aria-hidden="true" />
        ) : (
          <CheckCircleIcon className="w-5 h-5 sm:w-6 sm:h-6 text-green-400 shrink-0" aria-hidden="true" />
        )}
        <h3 className="text-xl sm:text-2xl text-white font-iceland">Needs attention</h3>
        <span className="ml-auto text-xs text-gray-500 font-inter">
          {total === 0
            ? "All clear"
            : `${total} ${total === 1 ? "item" : "items"} waiting on you`}
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
        {groups.map((group) => {
          const Icon = group.icon;
          return (
            <section
              key={group.key}
              aria-labelledby={`attention-${group.key}`}
              className="min-w-0 rounded-lg bg-gray-700/30 border border-gray-700/50 p-3 sm:p-4"
            >
              <div className="flex items-center gap-2 mb-2">
                <Icon className="w-4 h-4 text-gray-400 shrink-0" aria-hidden="true" />
                <h4
                  id={`attention-${group.key}`}
                  className="text-sm font-semibold text-gray-300 font-inter truncate"
                >
                  {group.title}
                </h4>
                <span
                  className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold font-inter tabular-nums ${
                    group.count > 0
                      ? "bg-gold/15 text-gold"
                      : "bg-gray-700/60 text-gray-500"
                  }`}
                >
                  {group.count}
                </span>
              </div>

              {group.rows.length === 0 ? (
                <p className="text-xs text-gray-500 font-inter py-2">{group.empty}</p>
              ) : (
                <ul className="divide-y divide-gray-700/50">
                  {group.rows.map((row) => (
                    <li key={row.key}>
                      <Link
                        href={row.href}
                        className="block py-2 -mx-1 px-1 rounded-sm hover:bg-gray-700/40 transition-colors font-inter"
                      >
                        <span className="flex items-baseline gap-2">
                          <span className="min-w-0 flex-1 text-sm text-white truncate">
                            {row.primary}
                          </span>
                          <span
                            className={`shrink-0 text-xs tabular-nums ${
                              row.urgent ? "text-red-400" : "text-gray-400"
                            }`}
                          >
                            {row.note}
                          </span>
                        </span>
                        {row.secondary ? (
                          <span className="block text-xs text-gray-500 truncate">
                            {row.secondary}
                          </span>
                        ) : null}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}

              {group.count > group.rows.length ? (
                <Link
                  href={group.allHref}
                  className="mt-2 inline-block text-xs text-gold hover:underline font-inter"
                >
                  View all {group.count}
                </Link>
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}
