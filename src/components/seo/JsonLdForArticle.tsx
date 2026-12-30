/**
 * JSON-LD for a blog post (`BlogPosting`, the Article subtype Google lists
 * for blogs). Author and publisher are the shared Person and company nodes
 * (lib/seo/entities), same `@id` as on the home and /about.
 *
 * Usage:
 * import { JsonLdForArticle } from "@/components/seo/JsonLdForArticle";
 *
 * <JsonLdForArticle
 *   url="https://example.com/blog/post"
 *   headline="Article Title"
 *   description="Article description"
 *   image="https://example.com/blog/post/opengraph-image"
 *   datePublished="2026-01-01"
 *   dateModified="2026-02-01"
 *   keywords={["Next.js", "SEO"]}
 *   locale="en"
 * />
 */

import type { Locale } from "@/i18n/routing";
import { organizationNode, personNode } from "@/lib/seo/entities";
import { IN_LANGUAGE } from "@/lib/seo/inLanguage";
import { serializeJsonLd } from "@/lib/seo/jsonLd";

type JsonLdForArticleProps = {
  url: string;
  headline: string;
  description: string;
  image: string;
  datePublished: string;
  dateModified: string;
  keywords?: string[];
  locale: Locale;
};

export function JsonLdForArticle({
  url,
  headline,
  description,
  image,
  datePublished,
  dateModified,
  keywords,
  locale,
}: JsonLdForArticleProps) {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline,
    description,
    image,
    datePublished,
    dateModified,
    inLanguage: IN_LANGUAGE[locale],
    ...(keywords?.length && { keywords }),
    author: personNode(locale),
    publisher: organizationNode,
    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": url,
    },
  };

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
    />
  );
}
