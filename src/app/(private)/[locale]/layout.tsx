import type { Metadata } from "next";
import { fontVariables } from "@/app/fonts";

import "../../globals.css";

import LocaleBody from "@/components/layout/LocaleBody";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { localizedRootMetadata, rootMetadata } from "@/config/metadata";
import { routing } from "@/i18n/routing";

// A customer's page is never something to find in a search engine
const PRIVATE_ROBOTS: Metadata["robots"] = { index: false, follow: false };

export async function generateMetadata({ params }: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return { ...rootMetadata, robots: PRIVATE_ROBOTS };
  return {
    ...localizedRootMetadata(locale, await getTranslations({ locale, namespace: "Metadata" })),
    robots: PRIVATE_ROBOTS,
  };
}

// Same two languages as the public site. The pages render per request on
// their own: they read a token, a query string or the database.
export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}
export const dynamicParams = false;

/**
 * Root layout of the pages whose URL carries customer data: quote, project,
 * payment and subscription links, the Stripe return pages and the newsletter
 * unsubscribe (the list is config/privateRoutes, checked by its test).
 *
 * On purpose it loads NO analytics, ad pixel or visit tracker, so the token,
 * the Checkout Session id or the email in the address never reaches Google,
 * Meta or LinkedIn, on the first view or on any later event. Being a root
 * layout of its own is what makes that hold: Next.js does a full page load
 * when a visitor moves between this layout and the public one, so a tag that
 * was loaded on a public page is not running here.
 *
 * `no-referrer` keeps the address out of the Referer header (Stripe, any
 * outside link) and out of `document.referrer` on the next public page, which
 * Google Analytics would otherwise report. next.config.ts sends the same
 * policy as a header.
 */
export default async function PrivateLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  // Lets next-intl read the locale without request headers
  setRequestLocale(locale);

  return (
    <html lang={locale} data-scroll-behavior="smooth" className={fontVariables} suppressHydrationWarning>
      <head>
        <meta name="referrer" content="no-referrer" />
      </head>
      <LocaleBody>{children}</LocaleBody>
    </html>
  );
}
