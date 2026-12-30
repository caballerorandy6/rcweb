/**
 * robots.txt. Public pages are listed in both languages (the English URL and
 * its `/es/...` translation come from routing.pathnames, so a renamed slug
 * cannot drift from here); the backoffice and the token/transactional pages
 * are kept out of the index in both languages too.
 */

import type { MetadataRoute } from "next";
import { siteConfig } from "@/config/site";
import { localizePathname } from "@/i18n/paths";
import { routing, type AppPathname } from "@/i18n/routing";

/** The same page in every language, e.g. `/services` and `/es/servicios` */
function everyLanguage(pathname: AppPathname, params?: Record<string, string>): string[] {
  return routing.locales.map((locale) => localizePathname(pathname, locale, params));
}

const PUBLIC_PAGES: AppPathname[] = [
  "/",
  "/about",
  "/blog",
  "/schedule",
  "/privacy-policy",
  "/terms-of-service",
  "/refund-policy",
  "/web-developer-houston-tx",
  "/contractor-websites-houston",
  "/restaurant-websites-houston",
  "/services",
  "/projects-portfolio",
  "/case-study/al-barril",
  "/case-study/clinica-gessner",
  "/case-study/clinica-airline",
  "/case-study/leos-home-experts",
  "/case-study/dulce-antojo",
  "/case-study/gsmactx",
];


export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          ...PUBLIC_PAGES.flatMap((pathname) => everyLanguage(pathname)),
          ...everyLanguage("/services/[slug]", { slug: "*" }),
        ],
        disallow: [
          "/admin-dashboard",
          "/contacts",
          "/newsletter",
          "/projects",
          "/sms",
          "/manage-invoices",
          "/api/invoice/*",
          "/api/cron/*",
          "/tools/tiktok/api/*",
          // Opening a payment link starts a Stripe Checkout: keep crawlers out.
          // The other private pages (payment steps, unsubscribe, token links,
          // /admin/login, /tools/tiktok) are NOT listed here on purpose: they carry a noindex tag, and a
          // crawler blocked by robots.txt never reads it and may index the
          // bare URL anyway (Bing did with /unsubscribe)
          ...everyLanguage("/pay/[token]", { token: "*" }),
        ],
      },
    ],
    sitemap: `${siteConfig.baseUrl}/sitemap.xml`,
  };
}
