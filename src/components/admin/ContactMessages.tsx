"use client";

import { useEffect, useState, useTransition } from "react";
import {
  getContactMessagesAction,
  type ContactMessageItem,
} from "@/actions/contacts/getContactMessagesAction";
import type { ContactMessageSource } from "@/generated/prisma/enums";
import { formatDateTime } from "@/lib/utils";

const SOURCE_LABELS: Record<ContactMessageSource, string> = {
  contact_form: "Contact form",
  schedule_page: "Schedule page",
};

type ContactMessagesProps = {
  contactId: string;
  contactName: string;
  /** Title of an offer id, or null when the id is not in the catalogue */
  serviceTitle: (id: string | null) => string | null;
};

type Loaded = { messages: ContactMessageItem[]; hasMore: boolean };

/**
 * What a contact wrote on the public forms, newest first. Read from the server
 * when the admin opens it; the body is always rendered as text.
 */
export default function ContactMessages({ contactId, contactName, serviceTitle }: ContactMessagesProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const load = (skip: number) => {
    startTransition(async () => {
      const result = await getContactMessagesAction(contactId, skip);
      if (result.success) {
        setError(null);
        setLoaded((previous) => ({
          messages: skip === 0 ? result.data.messages : [...(previous?.messages ?? []), ...result.data.messages],
          hasMore: result.data.hasMore,
        }));
      } else {
        setError(result.error);
      }
    });
  };

  useEffect(() => {
    let current = true;
    getContactMessagesAction(contactId, 0).then((result) => {
      if (!current) return;
      if (result.success) setLoaded(result.data);
      else setError(result.error);
    });
    return () => {
      current = false;
    };
  }, [contactId]);

  const retry = (
    <p role="alert" className="text-sm text-red-300">
      {error}.{" "}
      <button
        type="button"
        onClick={() => load(loaded?.messages.length ?? 0)}
        disabled={isPending}
        className="font-medium text-gold underline underline-offset-4 hover:text-gold/80 disabled:opacity-50"
      >
        Try again
      </button>
    </p>
  );

  if (!loaded) {
    return error ? (
      retry
    ) : (
      <p role="status" className="text-sm text-gray-400">
        Loading messages…
      </p>
    );
  }

  if (loaded.messages.length === 0) {
    return <p className="text-sm text-gray-400">No messages saved for {contactName}.</p>;
  }

  return (
    <div className="space-y-4">
      <ol className="space-y-4" aria-label={`Messages from ${contactName}, newest first`}>
        {loaded.messages.map((message) => {
          const service = serviceTitle(message.serviceInterest);
          return (
            <li key={message.id}>
              <p className="text-xs text-gray-400">
                <time dateTime={new Date(message.createdAt).toISOString()} className="tabular-nums">
                  {formatDateTime(message.createdAt)}
                </time>
                {" · "}
                {SOURCE_LABELS[message.source]}
                {service ? ` · ${service}` : ""}
              </p>
              <p className="mt-1 max-w-[70ch] whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed text-gray-100">
                {message.body}
              </p>
            </li>
          );
        })}
      </ol>
      {error ? retry : null}
      {loaded.hasMore && !error ? (
        <button
          type="button"
          onClick={() => load(loaded.messages.length)}
          disabled={isPending}
          className="inline-flex items-center rounded-lg border border-gray-600 bg-gray-700/40 px-2.5 py-1.5 text-xs font-medium text-gray-200 transition-colors hover:bg-gray-700/70 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isPending ? "Loading…" : "Show older"}
        </button>
      ) : null}
    </div>
  );
}
