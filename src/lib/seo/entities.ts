import { siteConfig } from "@/config/site";
import { localizePathname } from "@/i18n/paths";
import type { Locale } from "@/i18n/routing";
import { COMPANY } from "@/lib/company";

/**
 * The two entities every structured data block refers to: the company and its
 * founder. Google reads each page on its own, so a bare `{ "@id" }` pointing
 * at the home page tells it nothing: outside the home, blocks embed these
 * short nodes (type, name, URL) with the same `@id` as the full ones, and the
 * graph stays one company and one person across the site.
 */
export const ORGANIZATION_ID = `${siteConfig.baseUrl}/#organization`;
export const PERSON_ID = `${siteConfig.baseUrl}/#randy-caballero`;
export const WEBSITE_ID = `${siteConfig.baseUrl}/#website`;

/** City only: the postal address is private (see COMPANY_POSTAL_ADDRESS) */
export const ORGANIZATION_ADDRESS = {
  "@type": "PostalAddress",
  addressLocality: "Houston",
  addressRegion: "TX",
  addressCountry: "US",
} as const;

/** Full block: JsonLdForLocalBusiness (home and /web-developer-houston-tx) */
export const organizationNode = {
  "@type": "ProfessionalService",
  "@id": ORGANIZATION_ID,
  name: siteConfig.siteName,
  url: siteConfig.baseUrl,
  logo: `${siteConfig.baseUrl}${siteConfig.logoImg}`,
  image: `${siteConfig.baseUrl}${siteConfig.logoImg}`,
  telephone: COMPANY.phone,
  address: ORGANIZATION_ADDRESS,
} as const;

/** Full block: /about */
export function personNode(locale: Locale) {
  return {
    "@type": "Person",
    "@id": PERSON_ID,
    name: siteConfig.author.name,
    url: `${siteConfig.baseUrl}${localizePathname("/about", locale)}`,
  } as const;
}
