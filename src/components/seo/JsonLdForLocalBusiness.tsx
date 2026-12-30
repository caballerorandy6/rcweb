import { siteConfig } from "@/config/site";
import { offers } from "@/lib/data";
import { offerToSchemaOffer } from "@/lib/seo/offerJsonLd";
import type { Locale } from "@/i18n/routing";
import { getLocale, getTranslations } from "next-intl/server";
import { getPublicGoogleReviews } from "@/lib/googleReviews/queries";
import { organizationNode, personNode } from "@/lib/seo/entities";
import { serializeJsonLd } from "@/lib/seo/jsonLd";
import { isZelleAvailable } from "@/lib/company";

/**
 * The company as a single entity. ProfessionalService is a LocalBusiness,
 * which is an Organization, so one block covers all three. The rating and
 * the reviews come from the Business Profile copy in the database (weekly
 * sync); Google treats them as self-serving (no stars in the SERP), but AI
 * engines and other consumers still read them.
 *
 * `withReviews` only on a page that shows those reviews: Google's structured
 * data policies forbid marking up content the visitor cannot see.
 */
export async function JsonLdForLocalBusiness({ withReviews = false }: { withReviews?: boolean }) {
  const [google, t, locale] = await Promise.all([
    withReviews ? getPublicGoogleReviews() : null,
    getTranslations("Metadata"),
    getLocale(),
  ]);

  const jsonLd = {
    "@context": "https://schema.org",
    ...organizationNode,
    alternateName: siteConfig.alternateNames,
    description: t("siteDescription"),
    email: siteConfig.author.email,
    priceRange: "$$",
    currenciesAccepted: "USD",
    paymentAccepted: ["Credit Card", "Debit Card", ...(isZelleAvailable() ? ["Zelle"] : [])],
    areaServed: [
      {
        "@type": "City",
        name: "Houston",
        "@id": "https://www.wikidata.org/wiki/Q16555",
      },
      {
        "@type": "State",
        name: "Texas",
        "@id": "https://www.wikidata.org/wiki/Q1439",
      },
      {
        "@type": "Country",
        name: "United States",
        "@id": "https://www.wikidata.org/wiki/Q30",
      },
    ],
    geo: {
      "@type": "GeoCoordinates",
      latitude: 29.7604,
      longitude: -95.3698,
    },
    contactPoint: {
      "@type": "ContactPoint",
      telephone: organizationNode.telephone,
      contactType: "Customer Service",
      email: siteConfig.author.email,
      availableLanguage: ["English", "Spanish"],
    },
    serviceType: [
      "Web Development",
      "Web Design",
      "E-commerce Development",
      "Custom Web Applications",
      "API Development",
      "Digital Consulting",
    ],
    hasOfferCatalog: {
      "@type": "OfferCatalog",
      name: "Web Development Services",
      // Same five offers as the pricing section and /services
      itemListElement: offers.map((offer) => ({
        ...offerToSchemaOffer(offer),
        itemOffered: {
          "@type": "Service",
          name: offer.title,
          description: offer.description,
        },
      })),
    },
    founder: { ...personNode(locale as Locale), jobTitle: "Full-Stack Developer" },
    // Every public profile in siteConfig.social; add new ones there, not here
    sameAs: Object.values(siteConfig.social),
    ...(google && {
      aggregateRating: {
        "@type": "AggregateRating",
        ratingValue: google.averageRating,
        reviewCount: google.totalReviewCount,
        bestRating: 5,
        worstRating: 1,
      },
      review: google.reviews.map((review) => ({
        "@type": "Review",
        author: { "@type": "Person", name: review.author },
        datePublished: review.createTime.toISOString().slice(0, 10),
        reviewBody: review.text,
        reviewRating: {
          "@type": "Rating",
          ratingValue: review.rating,
          bestRating: 5,
          worstRating: 1,
        },
      })),
    }),
  };

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
    />
  );
}
