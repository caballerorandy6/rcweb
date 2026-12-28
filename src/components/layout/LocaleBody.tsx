import type { ReactNode } from "react";
import { Toaster } from "sonner";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";

import ConditionalLayout from "@/components/layout/ConditionalLayout";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import ContactBar from "@/components/layout/ContactBar";
import { pickClientMessages } from "@/i18n/clientMessages";

type LocaleBodyProps = {
  children: ReactNode;
  /** Measurement components of the public site; the private pages pass none */
  trackers?: ReactNode;
};

/**
 * What the two translated root layouts share inside `<body>`: skip link,
 * toasts, translations for client components, header, footer and the contact
 * bar. The public site (`app/[locale]`) adds analytics around it; the customer
 * pages (`app/(private)/[locale]`) add nothing.
 */
export default async function LocaleBody({ children, trackers }: LocaleBodyProps) {
  const [messages, t] = await Promise.all([getMessages(), getTranslations("Common")]);

  return (
    <body className="antialiased text-pretty bg-gray-950">
      {/* Skip to main content link for accessibility (WCAG 2.1 Level A) */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-9999 focus:px-4 focus:py-2 focus:bg-gold focus:text-black focus:rounded-lg focus:font-semibold focus:outline-hidden"
      >
        {t("skipToContent")}
      </a>
      {trackers}

      <Toaster position="top-center" richColors closeButton containerAriaLabel={t("notifications")} />
      {/* Client components only get the namespaces they use (see clientMessages) */}
      <NextIntlClientProvider messages={pickClientMessages(messages)}>
        <ConditionalLayout header={<Header />} footer={<Footer />} contactBar={<ContactBar />}>
          {children}
        </ConditionalLayout>
      </NextIntlClientProvider>
    </body>
  );
}
