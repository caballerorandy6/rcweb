"use client";

import { Fragment, useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { toast } from "sonner";
import { formatDate } from "@/lib/utils";
import { createContactAction } from "@/actions/contacts/createContactAction";
import { deleteContactAction } from "@/actions/contacts/deleteContactAction";
import { updateContactAction } from "@/actions/contacts/updateContactAction";
import type { ContactWithRelations as Contact, ContactsPage } from "@/actions/contacts/getContactsAction";
import type { ContactChannel, LeadStatus, SmsConsent, SmsConsentSource } from "@/generated/prisma/enums";
import type { ServiceOption } from "@/components/forms/DialogForm";
import { CONTACT_CHANNELS, CONTACT_CHANNEL_LABELS } from "@/lib/contactChannel";
import { CONTACTS_PAGE_SIZE, MAX_SEARCH_LENGTH, contactsHref } from "@/lib/contactSearch";
import { LEAD_STATUSES, LEAD_STATUS_CLASSES, LEAD_STATUS_LABELS } from "@/lib/leadStatus";
import { leadSourceLabel } from "@/lib/leadSources";
import { SUPPRESSION_LABELS } from "@/lib/emailCampaign/deliveryRules";
import ContactMessages from "@/components/admin/ContactMessages";
import NotSentNotice from "@/components/forms/NotSentNotice";
import { notSentFormProps } from "@/lib/forms/notSent";

type ContactManagementProps = ContactsPage & {
  /** The search the list was read with (`?q=`) */
  search: string;
  /** Offers for the "Interested in" select (id + title only) */
  serviceOptions: ServiceOption[];
  /** Open the "new contact" form on load (dashboard shortcut) */
  openNew: boolean;
};

type NewContactForm = {
  name: string;
  email: string;
  phone: string;
  marketingConsent: boolean;
  smsConsent: boolean;
  service: ServiceOption["id"] | "";
  preferredChannel: ContactChannel | "";
};

/** `sms` holds only the numbers whose permission the admin changed */
type EditingContact = { id: string; name: string; marketingConsent: boolean; sms: Record<string, boolean> };

const emptyContact: NewContactForm = {
  name: "",
  email: "",
  phone: "",
  marketingConsent: false,
  smsConsent: false,
  service: "",
  preferredChannel: "",
};

/** Wait after the last key before asking the server */
const SEARCH_DELAY_MS = 300;

const ACCENTS = {
  gold: "border-gold/20 hover:border-gold/40 text-white",
  blue: "border-blue-500/20 hover:border-blue-500/40 text-blue-400",
  orange: "border-orange-500/20 hover:border-orange-500/40 text-orange-400",
  green: "border-green-500/20 hover:border-green-500/40 text-green-400",
} as const;

const SMS_BADGES: Record<SmsConsent, { label: string; className: string }> = {
  granted: { label: "Yes", className: "bg-green-500/10 text-green-400 border-green-500/40" },
  none: { label: "No", className: "bg-gray-500/10 text-gray-400 border-gray-500/40" },
  stopped: { label: "STOP", className: "bg-red-500/10 text-red-400 border-red-500/40" },
};

const SMS_SOURCES: Record<SmsConsentSource, string> = {
  start_sms: "Texted START",
  contact_form: "Contact form",
  admin: "Changed here",
  stop_sms: "Texted STOP",
  twilio_block: "Blocked by Twilio after a STOP",
};

const input =
  "w-full p-2 bg-gray-700 text-white rounded-lg border border-gray-600 focus:border-gold focus:outline-hidden";
const button =
  "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors disabled:opacity-50 disabled:cursor-not-allowed";
const neutralButton = `${button} bg-gray-700/40 text-gray-200 border-gray-600 hover:bg-gray-700/70`;
const dangerButton = `${button} bg-red-500/10 text-red-400 border-red-500/40 hover:bg-red-500/20`;

function StatCard({
  label,
  value,
  hint,
  accent,
}: {
  label: string;
  value: number;
  hint?: string;
  accent: keyof typeof ACCENTS;
}) {
  return (
    <div
      className={`bg-linear-to-br from-gray-800/80 to-gray-900/80 border rounded-xl p-4 sm:p-6 shadow-lg shadow-black/20 transition-colors duration-300 ${ACCENTS[accent]}`}
    >
      <h3 className="text-gray-400 text-xs sm:text-sm mb-2 font-medium">{label}</h3>
      <p className="text-2xl sm:text-3xl font-iceland">{value}</p>
      {hint ? <p className="text-xs text-gray-500 mt-1">{hint}</p> : null}
    </div>
  );
}

function Badge({ label, className }: { label: string; className: string }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold border ${className}`}>
      {label}
    </span>
  );
}

function Th({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <th
      className={`px-4 py-3 sm:py-4 text-xs sm:text-sm font-semibold text-gold uppercase tracking-wider ${className}`}
    >
      {children}
    </th>
  );
}

function PageLink({
  href,
  disabled,
  rel,
  children,
}: {
  href: string;
  disabled: boolean;
  rel: "prev" | "next";
  children: React.ReactNode;
}) {
  const className = `${neutralButton} px-4 py-2.5 text-sm`;
  return disabled ? (
    <span aria-disabled="true" className={`${className} opacity-50 cursor-not-allowed`}>
      {children}
    </span>
  ) : (
    <Link href={href as Route} rel={rel} className={className}>
      {children}
    </Link>
  );
}

const percent = (part: number, total: number) =>
  total > 0 ? `${Math.round((part / total) * 100)}%` : "0%";

/**
 * Contacts and their place in the pipeline. The list is server data: the
 * search and the page live in the URL, and after every action the route is
 * refreshed instead of re-fetching from the client.
 */
export default function ContactManagement({
  contacts,
  matches,
  page,
  pageCount,
  totals,
  search,
  serviceOptions,
  openNew,
}: ContactManagementProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [showForm, setShowForm] = useState(openNew);
  const [formData, setFormData] = useState<NewContactForm>(emptyContact);
  const [editing, setEditing] = useState<EditingContact | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  // The contact whose form messages are open, one at a time
  const [messagesOpenId, setMessagesOpenId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState(search);
  // The last search this page asked for. When the URL shows another one (the
  // sidebar link, the Back button), the box follows the URL
  const [requested, setRequested] = useState(search);
  const [isSearching, startSearch] = useTransition();
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  if (!isSearching && search !== requested) {
    setRequested(search);
    setSearchTerm(search);
  }
  useEffect(() => () => clearTimeout(searchTimer.current), []);

  // ?action=new arrives with the form open: what was typed or ticked before
  // React started is in the page but not in the state, and would be lost
  const newContactForm = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const fields = newContactForm.current?.elements;
    if (!fields) return;
    const field = (name: string) => fields.namedItem(`new-contact-${name}`) as HTMLInputElement;
    setFormData({
      name: field("name").value,
      email: field("email").value,
      phone: field("phone").value,
      marketingConsent: field("marketing").checked,
      smsConsent: field("sms").checked,
      service: field("service").value as NewContactForm["service"],
      preferredChannel: field("channel").value as NewContactForm["preferredChannel"],
    });
  }, []);

  const handleSearch = (typed: string) => {
    setSearchTerm(typed);
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      const next = typed.trim();
      if (next === requested) return;
      setRequested(next);
      startSearch(() => router.replace(contactsHref(next) as Route, { scroll: false }));
    }, SEARCH_DELAY_MS);
  };

  const serviceTitle = (id: string | null) =>
    serviceOptions.find((option) => option.id === id)?.title ?? null;

  const first = (page - 1) * CONTACTS_PAGE_SIZE + 1;

  const handleCreateContact = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    startTransition(async () => {
      const result = await createContactAction(
        { ...formData, preferredChannel: formData.preferredChannel || undefined },
        undefined,
        undefined,
        "manual"
      );
      if (result.success) {
        // Says so when the number texted STOP and stays without SMS
        toast.success(result.message);
        setShowForm(false);
        setFormData(emptyContact);
        // The newest contact is on the first page
        if (page > 1) router.replace(contactsHref(search) as Route);
        router.refresh();
      } else {
        toast.error(
          Object.values(result.errors).flat().join(", ") || result.message || "Failed to save contact"
        );
      }
    });
  };

  const handleUpdateContact = (contact: EditingContact) => {
    startTransition(async () => {
      const result = await updateContactAction(contact.id, {
        name: contact.name,
        marketingConsent: contact.marketingConsent,
        sms: Object.entries(contact.sms).map(([phoneId, granted]) => ({ phoneId, granted })),
      });
      if (result.success) {
        // A bounced address stays out of campaigns even with Email on: say so
        if (result.notice) toast.warning(result.notice, { duration: 10000 });
        else toast.success("Contact updated");
        setEditing(null);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  };

  const handleLeadStatus = (contact: Contact, leadStatus: LeadStatus) => {
    startTransition(async () => {
      const result = await updateContactAction(contact.id, { leadStatus });
      if (result.success) {
        toast.success(`${contact.name}: ${LEAD_STATUS_LABELS[leadStatus]}`);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  };

  const handleDeleteContact = (id: string) => {
    startTransition(async () => {
      const result = await deleteContactAction(id);
      if (result.success) {
        toast.success("Contact deleted");
        setConfirmDeleteId(null);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  };

  return (
    <div className="space-y-6 sm:space-y-8 px-4 sm:px-6 lg:px-8 py-4 sm:py-6 font-inter">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
        <div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl text-gold font-iceland mb-2">Contacts</h1>
          <p className="text-base sm:text-lg text-gray-400">
            Every lead from the site, campaigns or added by hand, with where they are in the pipeline.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((value) => !value)}
          aria-expanded={showForm}
          aria-controls="new-contact"
          className="bg-gold text-gray-900 px-4 py-2 rounded-lg font-semibold hover:bg-gold/90 transition-colors whitespace-nowrap"
        >
          {showForm ? "Close form" : "+ Add Contact"}
        </button>
      </div>

      {showForm ? (
        <section
          id="new-contact"
          aria-labelledby="new-contact-title"
          className="bg-linear-to-br from-gray-800/80 to-gray-900/80 border border-gray-700/50 rounded-xl p-5 sm:p-6 shadow-xl shadow-black/20"
        >
          <h2 id="new-contact-title" className="text-xl text-gold font-iceland mb-4">
            New contact
          </h2>
          <form
            ref={newContactForm}
            {...notSentFormProps("new-contact")}
            onSubmit={handleCreateContact}
            className="grid gap-4 sm:grid-cols-2"
          >
            <NotSentNotice form="new-contact">
              Nothing was saved: the page was still loading. Please fill this in again. If it keeps
              happening, check that JavaScript is on in your browser.
            </NotSentNotice>
            <div>
              <label htmlFor="new-contact-name" className="block text-sm text-gray-300 mb-1">
                Name
              </label>
              <input
                id="new-contact-name"
                type="text"
                required
                minLength={2}
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                className={input}
              />
            </div>
            <div>
              <label htmlFor="new-contact-email" className="block text-sm text-gray-300 mb-1">
                Email
              </label>
              <input
                id="new-contact-email"
                type="email"
                required
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className={input}
              />
            </div>
            <div>
              <label htmlFor="new-contact-phone" className="block text-sm text-gray-300 mb-1">
                Phone
              </label>
              <input
                id="new-contact-phone"
                type="tel"
                required
                minLength={10}
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                className={input}
              />
            </div>
            <div>
              <label htmlFor="new-contact-service" className="block text-sm text-gray-300 mb-1">
                Interested in
              </label>
              <select
                id="new-contact-service"
                value={formData.service}
                onChange={(e) =>
                  setFormData({ ...formData, service: e.target.value as NewContactForm["service"] })
                }
                className={input}
              >
                <option value="">Not sure yet</option>
                {serviceOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="new-contact-channel" className="block text-sm text-gray-300 mb-1">
                Preferred channel
              </label>
              <select
                id="new-contact-channel"
                value={formData.preferredChannel}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    preferredChannel: e.target.value as NewContactForm["preferredChannel"],
                  })
                }
                className={input}
              >
                <option value="">No preference</option>
                {CONTACT_CHANNELS.map((channel) => (
                  <option key={channel} value={channel}>
                    {CONTACT_CHANNEL_LABELS[channel]}
                  </option>
                ))}
              </select>
            </div>
            <fieldset className="self-end space-y-2 pb-1 text-sm text-gray-300">
              <legend className="mb-1">Permissions the customer gave</legend>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  id="new-contact-marketing"
                  type="checkbox"
                  checked={formData.marketingConsent}
                  onChange={(e) => setFormData({ ...formData, marketingConsent: e.target.checked })}
                  className="accent-gold"
                />
                Marketing emails
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  id="new-contact-sms"
                  type="checkbox"
                  checked={formData.smsConsent}
                  onChange={(e) => setFormData({ ...formData, smsConsent: e.target.checked })}
                  className="accent-gold"
                />
                Marketing texts (SMS) to this phone
              </label>
            </fieldset>
            <div className="sm:col-span-2 flex flex-wrap gap-3 pt-2">
              <button
                type="submit"
                disabled={isPending}
                className="bg-gold text-gray-900 px-4 py-2 rounded-lg font-semibold hover:bg-gold/90 disabled:opacity-50 transition-colors"
              >
                {isPending ? "Saving…" : "Save contact"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  setFormData(emptyContact);
                }}
                className="bg-gray-700 text-white px-4 py-2 rounded-lg hover:bg-gray-600 transition-colors"
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 sm:gap-6 max-lg:[&>*:first-child]:col-span-2">
        <StatCard label="Total contacts" value={totals.contacts} accent="gold" />
        <StatCard
          label="Email permission"
          value={totals.emailPermission}
          hint={`${percent(totals.emailPermission, totals.contacts)} of contacts`}
          accent="blue"
        />
        <StatCard
          label="SMS permission"
          value={totals.smsPermission}
          hint={`${percent(totals.smsPermission, totals.phones)} of phones`}
          accent="blue"
        />
        <StatCard label="Open leads" value={totals.openLeads} hint="New to proposal sent" accent="orange" />
        <StatCard label="Won" value={totals.won} hint={percent(totals.won, totals.contacts)} accent="green" />
      </div>

      <div className="flex flex-col md:flex-row md:items-center gap-3 md:gap-4">
        <label htmlFor="contact-search" className="sr-only">
          Search contacts
        </label>
        <input
          id="contact-search"
          type="search"
          placeholder="Search by name, email, or phone…"
          value={searchTerm}
          maxLength={MAX_SEARCH_LENGTH}
          onChange={(e) => handleSearch(e.target.value)}
          className="w-full md:w-96 p-3 bg-gray-800 text-white rounded-lg border border-gray-700 focus:border-gold focus:outline-hidden"
        />
        <p role="status" className="text-sm text-gray-400 tabular-nums">
          {isSearching
            ? "Searching…"
            : matches === 0
              ? null
              : `${first}–${first + contacts.length - 1} of ${matches}${search ? " matches" : ""}`}
        </p>
      </div>

      <div className="bg-linear-to-br from-gray-800/80 to-gray-900/80 border border-gray-700/50 rounded-xl overflow-hidden shadow-xl shadow-black/20">
        {contacts.length === 0 ? (
          <div className="p-10 text-center text-gray-400">
            <p className="mb-2">{totals.contacts === 0 ? "No contacts yet." : "No contacts match that search."}</p>
            {totals.contacts === 0 ? (
              <p className="text-sm text-gray-500">
                Leads arrive from the contact form, the newsletter and SMS opt-ins, or add one by hand.
              </p>
            ) : null}
          </div>
        ) : (
          // relative: the sr-only labels of the columns scrolled out of view are
          // absolutely positioned and, without it, widen the whole page on a phone
          <div className="relative overflow-x-auto @container">
            <table className="w-full">
              <thead>
                <tr className="bg-linear-to-r from-gray-700/80 to-gray-800/80 text-left border-b border-gray-700/50">
                  <Th>Name</Th>
                  <Th>Contact</Th>
                  <Th className="hidden lg:table-cell">Interested in</Th>
                  <Th>Status</Th>
                  <Th>Permissions</Th>
                  <Th>Actions</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-700/30">
                {contacts.map((contact) => {
                  const isEditing = editing?.id === contact.id;
                  const interest = serviceTitle(contact.serviceInterest);
                  const messageCount = contact._count.messages;
                  const messagesOpen = messagesOpenId === contact.id;
                  return (
                    <Fragment key={contact.id}>
                    <tr className="hover:bg-gray-700/20 transition-colors">
                      <td className="px-4 py-4 align-top">
                        {isEditing ? (
                          <>
                            <label htmlFor={`edit-name-${contact.id}`} className="sr-only">
                              Name
                            </label>
                            <input
                              id={`edit-name-${contact.id}`}
                              type="text"
                              value={editing.name}
                              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                              className={`${input} min-w-40`}
                            />
                          </>
                        ) : (
                          <div className="text-sm text-white font-semibold">{contact.name}</div>
                        )}
                        <div className="text-xs text-gray-500 mt-1 whitespace-nowrap">
                          {formatDate(contact.createdAt)}
                          {contact.source ? ` · ${leadSourceLabel(contact.source)}` : ""}
                        </div>
                        {messageCount > 0 ? (
                          <button
                            type="button"
                            onClick={() => setMessagesOpenId(messagesOpen ? null : contact.id)}
                            aria-expanded={messagesOpen}
                            aria-controls={`messages-${contact.id}`}
                            className="mt-1 -ml-1 rounded-sm px-1 py-1 text-xs font-medium text-gold underline underline-offset-4 decoration-gold/40 hover:decoration-gold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
                          >
                            {messagesOpen
                              ? "Hide messages"
                              : `${messageCount} ${messageCount === 1 ? "message" : "messages"}`}
                            <span className="sr-only"> from {contact.name}</span>
                          </button>
                        ) : null}
                      </td>
                      <td className="px-4 py-4 align-top text-sm">
                        <ul className="space-y-1 min-w-48 wrap-anywhere">
                          {contact.emails.map((email) => (
                            <li key={email.id} className="flex items-center gap-2 text-gray-300">
                              <span className="max-sm:truncate max-sm:max-w-[180px]">{email.email}</span>
                              {email.suppression ? (
                                <span title="Campaigns skip this address. Invoices and notices still reach it.">
                                  <Badge
                                    label={SUPPRESSION_LABELS[email.suppression]}
                                    className="bg-red-500/10 text-red-400 border-red-500/40 whitespace-nowrap"
                                  />
                                  <span className="sr-only">: campaigns skip this address</span>
                                </span>
                              ) : null}
                              {contact.marketingConsent && !email.suppression ? (
                                <a
                                  href={`/unsubscribe?email=${encodeURIComponent(email.email)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-xs text-red-400/80 hover:text-red-400"
                                  aria-label={`Unsubscribe ${email.email}`}
                                >
                                  Unsubscribe
                                </a>
                              ) : null}
                            </li>
                          ))}
                          {contact.phones.map((phone) => (
                            <li key={phone.id} className="text-gray-400">
                              {phone.phone}
                            </li>
                          ))}
                        </ul>
                        {interest || contact.preferredChannel ? (
                          <div className="lg:hidden text-xs text-gray-500 mt-1">
                            {interest ?? ""}
                            {interest && contact.preferredChannel ? " · " : ""}
                            {contact.preferredChannel ? `Prefers ${CONTACT_CHANNEL_LABELS[contact.preferredChannel]}` : ""}
                          </div>
                        ) : null}
                      </td>
                      <td className="hidden lg:table-cell px-4 py-4 align-top text-sm">
                        <div className="text-gray-300">{interest ?? <span className="text-gray-500">—</span>}</div>
                        {contact.preferredChannel ? (
                          <div className="text-xs text-gray-500 mt-1">
                            Prefers {CONTACT_CHANNEL_LABELS[contact.preferredChannel]}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-4 align-top">
                        <label htmlFor={`lead-status-${contact.id}`} className="sr-only">
                          Lead status for {contact.name}
                        </label>
                        <select
                          id={`lead-status-${contact.id}`}
                          value={contact.leadStatus}
                          disabled={isPending}
                          onChange={(e) => handleLeadStatus(contact, e.target.value as LeadStatus)}
                          className={`rounded-full border px-2.5 py-1 text-xs font-semibold bg-gray-900 focus:outline-hidden focus:ring-2 focus:ring-gold/50 disabled:opacity-50 ${LEAD_STATUS_CLASSES[contact.leadStatus]}`}
                        >
                          {LEAD_STATUSES.map((status) => (
                            <option key={status} value={status} className="bg-gray-900 text-white">
                              {LEAD_STATUS_LABELS[status]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-4 align-top text-sm text-gray-300">
                        <ul className="space-y-2 min-w-40">
                          <li>
                            {isEditing ? (
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={editing.marketingConsent}
                                  onChange={(e) => setEditing({ ...editing, marketingConsent: e.target.checked })}
                                  className="accent-gold"
                                />
                                Email
                              </label>
                            ) : (
                              <span className="flex items-center gap-2">
                                Email
                                <Badge {...SMS_BADGES[contact.marketingConsent ? "granted" : "none"]} />
                              </span>
                            )}
                          </li>
                          {contact.phones.map((phone) => {
                            const stopped = phone.smsConsent === "stopped";
                            return (
                              <li key={phone.id}>
                                {isEditing ? (
                                  <label
                                    className={`flex items-center gap-2 ${stopped ? "text-gray-400 cursor-not-allowed" : "cursor-pointer"}`}
                                  >
                                    <input
                                      type="checkbox"
                                      disabled={stopped}
                                      checked={editing.sms[phone.id] ?? phone.smsConsent === "granted"}
                                      onChange={(e) =>
                                        setEditing({
                                          ...editing,
                                          sms: { ...editing.sms, [phone.id]: e.target.checked },
                                        })
                                      }
                                      aria-describedby={`sms-origin-${phone.id}`}
                                      className="accent-gold"
                                    />
                                    SMS {phone.phone}
                                  </label>
                                ) : (
                                  <span className="flex items-center gap-2">
                                    SMS {contact.phones.length > 1 ? phone.phone : null}
                                    <Badge {...SMS_BADGES[phone.smsConsent]} />
                                  </span>
                                )}
                                {phone.smsConsentSource || (isEditing && stopped) ? (
                                  <p id={`sms-origin-${phone.id}`} className="text-xs text-gray-400 mt-0.5">
                                    {isEditing && stopped
                                      ? "Texted STOP: only a START from this number turns it on"
                                      : phone.smsConsentSource
                                        ? SMS_SOURCES[phone.smsConsentSource]
                                        : null}
                                    {phone.smsConsentAt && !(isEditing && stopped) ? (
                                      <span className="whitespace-nowrap"> · {formatDate(phone.smsConsentAt)}</span>
                                    ) : null}
                                  </p>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      </td>
                      <td className="px-4 py-4 align-top">
                        {isEditing ? (
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => handleUpdateContact(editing)}
                              disabled={isPending}
                              className={`${button} bg-gold/10 text-gold border-gold/40 hover:bg-gold/20`}
                            >
                              Save
                            </button>
                            <button type="button" onClick={() => setEditing(null)} className={neutralButton}>
                              Cancel
                            </button>
                          </div>
                        ) : confirmDeleteId === contact.id ? (
                          <div className="flex flex-wrap items-center gap-2 text-xs text-gray-300">
                            <span>Delete {contact.name}?</span>
                            <button
                              type="button"
                              onClick={() => handleDeleteContact(contact.id)}
                              disabled={isPending}
                              className={dangerButton}
                            >
                              Yes, delete
                            </button>
                            <button type="button" onClick={() => setConfirmDeleteId(null)} className={neutralButton}>
                              Keep
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            <Link href={`/quotes/new?contactId=${contact.id}` as Route} className={neutralButton}>
                              Quote
                            </Link>
                            <button
                              type="button"
                              onClick={() =>
                                setEditing({
                                  id: contact.id,
                                  name: contact.name,
                                  marketingConsent: contact.marketingConsent,
                                  sms: {},
                                })
                              }
                              className={neutralButton}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(contact.id)}
                              className={dangerButton}
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                    {messagesOpen ? (
                      <tr id={`messages-${contact.id}`} className="bg-gray-950/40">
                        <td colSpan={6} className="p-0">
                          {/* The table scrolls sideways on a phone: the panel
                              stays as wide as the visible part, so the text
                              is read without scrolling */}
                          <div className="sticky left-0 w-[100cqw] max-w-full px-4 py-4">
                            <ContactMessages
                              contactId={contact.id}
                              contactName={contact.name}
                              serviceTitle={serviceTitle}
                            />
                          </div>
                        </td>
                      </tr>
                    ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {pageCount > 1 ? (
        <nav aria-label="Contact pages" className="flex items-center justify-between gap-4 text-sm text-gray-400">
          <PageLink href={contactsHref(search, page - 1)} disabled={page === 1} rel="prev">
            Previous
          </PageLink>
          <span className="tabular-nums">
            Page {page} of {pageCount}
          </span>
          <PageLink href={contactsHref(search, page + 1)} disabled={page === pageCount} rel="next">
            Next
          </PageLink>
        </nav>
      ) : null}
    </div>
  );
}
