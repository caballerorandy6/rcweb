import { siteConfig } from "@/config/site";
import { localizePathname } from "@/i18n/paths";
import type { Locale } from "@/i18n/routing";
import { offerSlug, type Offer } from "@/lib/data";
import { organizationNode } from "@/lib/seo/entities";
import { offerToSchemaOffer } from "@/lib/seo/offerJsonLd";

/** One Service per catalogue offer: the home and its service page describe the same `@id` */
export function serviceJsonLd(offer: Offer, locale: Locale) {
  const url = `${siteConfig.baseUrl}${localizePathname("/services/[slug]", locale, { slug: offerSlug(offer, locale) })}`;
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    "@id": `${url}#service`,
    name: offer.title,
    description: offer.summary,
    url,
    serviceType: "Web Development",
    provider: organizationNode,
    areaServed: [
      { "@type": "City", name: "Houston", "@id": "https://www.wikidata.org/wiki/Q16555" },
      { "@type": "Country", name: "United States", "@id": "https://www.wikidata.org/wiki/Q30" },
    ],
    offers: offerToSchemaOffer(offer),
    availableChannel: {
      "@type": "ServiceChannel",
      serviceUrl: `${siteConfig.baseUrl}${localizePathname("/schedule", locale)}`,
      servicePhone: { "@type": "ContactPoint", telephone: organizationNode.telephone },
    },
  };
}
