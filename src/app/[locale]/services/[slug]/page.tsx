import Button from "@/components/ui/Button";
import { COMPANY } from "@/lib/company";
import type { Metadata, Route } from "next";
import { Link, type Href } from "@/i18n/navigation";
import { notFound, permanentRedirect } from "next/navigation";

import { getTranslations, setRequestLocale } from "next-intl/server";
import { JsonLdForBreadcrumb } from "@/components/seo/JsonLdForBreadcrumb";
import { JsonLdForFaq } from "@/components/seo/JsonLdForFaq";
import { siteConfig } from "@/config/site";
import { localizePathname } from "@/i18n/paths";
import type { Locale } from "@/i18n/routing";
import { getPostBySlug, type BlogPost } from "@/lib/blog";
import { getLocalizedCatalog, getLocalizedServicePage } from "@/lib/catalog";
import { offerPriceParts, offerSlug, offers } from "@/lib/data";
import { localizedBreadcrumbs } from "@/lib/seo/breadcrumbs";
import { offerToSchemaOffer } from "@/lib/seo/offerJsonLd";
import { genPageMetadata } from "@/utils/genPageMetadata";
import { serializeJsonLd } from "@/lib/seo/jsonLd";
import {
  CalendarDaysIcon,
  PhoneIcon,
  ArrowLeftIcon,
} from "@heroicons/react/24/outline";

type Props = PageProps<"/[locale]/services/[slug]">;

// Each language prerenders its own slugs and the other language's, which
// become static redirects (see below). Any other slug is a 404 without
// rendering: the [locale] layout sets dynamicParams = false.
export function generateStaticParams() {
  return offers.flatMap((offer) => [{ slug: offer.slug }, { slug: offer.slugEs }]);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, locale: rawLocale } = await params;
  const locale = rawLocale as Locale;
  const entry = await getLocalizedServicePage(slug, locale);

  if (!entry) return {};

  // hreflang pairs point at each language's own slug
  const localizedParams = (target: Locale) => ({ slug: offerSlug(entry.offer, target) });
  const meta = genPageMetadata({
    title: entry.page.metaTitle,
    description: entry.page.metaDescription,
    locale,
    pathname: "/services/[slug]",
    params: localizedParams(locale),
  });
  return {
    ...meta,
    alternates: {
      canonical: meta.alternates?.canonical,
      languages: {
        en: `${siteConfig.baseUrl}${localizePathname("/services/[slug]", "en", localizedParams("en"))}`,
        es: `${siteConfig.baseUrl}${localizePathname("/services/[slug]", "es", localizedParams("es"))}`,
        "x-default": `${siteConfig.baseUrl}${localizePathname("/services/[slug]", "en", localizedParams("en"))}`,
      },
    },
  };
}

export default async function ServicePage({ params }: Props) {
  const { slug, locale: rawLocale } = await params;
  const locale = rawLocale as Locale;
  setRequestLocale(locale);
  const entry = await getLocalizedServicePage(slug, locale);

  if (!entry) notFound();

  // The EN/ES switch keeps the slug of the page it is on: send it to this language's own slug
  const canonicalSlug = offerSlug(entry.offer, locale);
  if (slug !== canonicalSlug) {
    permanentRedirect(localizePathname("/services/[slug]", locale, { slug: canonicalSlug }) as Route);
  }

  const [t, common, { offers: localizedOffers, projects }, crumbs] = await Promise.all([
    getTranslations("Services.detail"),
    getTranslations("Common"),
    getLocalizedCatalog(locale),
    localizedBreadcrumbs(locale, [
      { key: "home", pathname: "/" },
      { key: "services", pathname: "/services" },
      { name: entry.offer.title, pathname: "/services/[slug]", params: { slug: offerSlug(entry.offer, locale) } },
    ]),
  ]);

  const { offer, page: service, priceLabels } = entry;
  const { prefix, amount } = offerPriceParts(offer, priceLabels);
  const priceParts = { prefix: prefix && t("startingAt"), amount };
  // Offers that need a scope first go to /schedule; the fixed-price plan is on the pricing section
  const primaryHref: Href = offer.quoteCta
    ? { pathname: "/schedule", query: { service: offer.id } }
    : { pathname: "/", hash: "pricing" };

  const relatedProjects = projects.filter(
    (p) => p.caseStudy && service.relatedProjects.includes(p.name)
  );
  const relatedServices = localizedOffers.filter((o) =>
    service.relatedServices.includes(o.id)
  );
  // Only posts that exist in this language: a Spanish page never links to an English-only post
  const relatedPosts = service.relatedPosts
    .map((postSlug) => getPostBySlug(postSlug, locale))
    .filter((post): post is BlogPost => post !== null);

  const serviceJsonLd = {
    "@context": "https://schema.org",
    "@type": "Service",
    name: offer.title,
    description: service.subheadline,
    offers: offerToSchemaOffer(offer),
    provider: {
      "@type": "ProfessionalService",
      name: siteConfig.siteName,
      url: siteConfig.baseUrl,
      telephone: "+1-346-375-7534",
      areaServed: {
        "@type": "City",
        name: "Houston",
        "@id": "https://www.wikidata.org/wiki/Q16555",
      },
    },
    areaServed: {
      "@type": "City",
      name: "Houston",
    },
    availableChannel: {
      "@type": "ServiceChannel",
      serviceUrl: `${siteConfig.baseUrl}${localizePathname("/schedule", locale)}`,
      servicePhone: "+1-346-375-7534",
    },
  };

  return (
    <>
      <JsonLdForBreadcrumb itemList={crumbs} />
      {service.faqs && service.faqs.length > 0 && <JsonLdForFaq faqs={service.faqs} />}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(serviceJsonLd) }}
      />

      <div className="bg-gray-950">
        {/* Hero */}
        <section className="relative pt-32 pb-20 sm:pt-40 sm:pb-28">
          <div className="absolute inset-0 bg-linear-to-b from-gold/5 via-transparent to-transparent" />
          <div className="relative mx-auto max-w-7xl px-6 lg:px-8">
            <div className="mx-auto max-w-3xl">
              <Link
                href="/services"
                className="inline-flex items-center gap-2 text-sm font-inter text-gold/70 hover:text-gold transition-colors mb-8"
              >
                <ArrowLeftIcon className="h-4 w-4" />
                {t("allServices")}
              </Link>

              <h1 className="text-4xl tracking-tight text-white sm:text-6xl font-iceland">
                {service.headline}
              </h1>

              <p className="mt-6 text-lg leading-8 text-gray-300 font-inter">
                {service.subheadline}
              </p>

              <div className="mt-8 flex items-center gap-4">
                {priceParts.prefix && (
                  <span className="text-sm font-inter text-gold/70">
                    {priceParts.prefix}
                  </span>
                )}
                <span className="text-2xl font-iceland text-gold">
                  {priceParts.amount}
                </span>
                <span className="text-sm font-inter text-gold/70">
                  {offer.quoteCta ? t("typically", { range: offer.range }) : offer.range} •{" "}
                  {offer.duration}
                </span>
              </div>

              <div className="mt-8 flex flex-col sm:flex-row gap-4">
                <Button href={primaryHref} size="lg">
                  <CalendarDaysIcon className="h-5 w-5" />
                  {service.cta}
                </Button>
                <Button href={COMPANY.phoneHref} variant="secondary">
                  <PhoneIcon className="h-5 w-5" />
                  {COMPANY.phoneDisplay}
                </Button>
              </div>
            </div>
          </div>
        </section>

        {/* Content */}
        <section className="py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-6 lg:px-8">
            <div className="mx-auto max-w-3xl">
              <p className="text-gray-300 font-inter leading-8 text-lg">
                {service.content}
              </p>

              <h2 className="mt-16 text-3xl tracking-tight text-white sm:text-4xl font-iceland">
                {service.localHeading}
              </h2>
              <p className="mt-6 text-gray-300 font-inter leading-8 text-lg">
                {service.localContent}
              </p>
              <p className="mt-6 text-gray-300 font-inter leading-8 text-lg">
                {service.remoteNote}
              </p>
            </div>
          </div>
        </section>

        {/* Features */}
        <section className="py-20 sm:py-28 bg-white/2">
          <div className="mx-auto max-w-7xl px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center mb-16">
              <h2 className="text-3xl tracking-tight text-white sm:text-4xl font-iceland">
                {t("included")}
              </h2>
            </div>

            <div className="mx-auto max-w-4xl grid grid-cols-1 gap-8 sm:grid-cols-2">
              {service.features.map((feature) => (
                <div
                  key={feature.title}
                  className="rounded-2xl border border-gold/20 bg-gray-900/50 p-6 lg:p-8 shadow-lg shadow-black/20 sm:last:odd:col-span-2"
                >
                  <h3 className="text-2xl text-white font-iceland">
                    {feature.title}
                  </h3>
                  <p className="mt-3 text-gray-400 font-inter leading-7">
                    {feature.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        {service.faqs && service.faqs.length > 0 && (
          <section className="py-20 sm:py-28">
            <div className="mx-auto max-w-7xl px-6 lg:px-8">
              <div className="mx-auto max-w-3xl">
                <h2 className="text-3xl tracking-tight text-white sm:text-4xl font-iceland text-center mb-12">
                  {t("faqTitle")}
                </h2>
                <dl className="space-y-10">
                  {service.faqs.map((faq) => (
                    <div key={faq.question}>
                      <dt className="text-2xl text-white font-iceland">{faq.question}</dt>
                      <dd className="mt-3 text-gray-300 font-inter leading-8">{faq.answer}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          </section>
        )}

        {/* Related Articles */}
        {relatedPosts.length > 0 && (
          <section className="py-20 sm:py-28">
            <div className="mx-auto max-w-7xl px-6 lg:px-8">
              <div className="mx-auto max-w-2xl text-center mb-16">
                <h2 className="text-3xl tracking-tight text-white sm:text-4xl font-iceland">
                  {t("relatedArticles")}
                </h2>
              </div>

              <div className="mx-auto max-w-4xl grid grid-cols-1 gap-8 sm:grid-cols-2">
                {relatedPosts.map((post) => (
                  <Link
                    key={post.slug}
                    href={{ pathname: "/blog/[slug]", params: { slug: post.slug } }}
                    className="group rounded-2xl border border-gold/20 bg-gray-900/50 p-6 lg:p-8 shadow-lg shadow-black/20 transition duration-200 hover:border-gold/50 hover:bg-gold/5"
                  >
                    <h3 className="text-2xl text-white font-iceland group-hover:text-gold transition-colors">
                      {post.title}
                    </h3>
                    <p className="mt-3 text-gray-400 font-inter leading-7 line-clamp-3">
                      {post.description}
                    </p>
                    <span className="mt-4 inline-flex text-sm font-medium text-gold group-hover:underline font-inter">
                      {t("readArticle")} &rarr;
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Related Projects */}
        {relatedProjects.length > 0 && (
          <section className="py-20 sm:py-28">
            <div className="mx-auto max-w-7xl px-6 lg:px-8">
              <div className="mx-auto max-w-2xl text-center mb-16">
                <h2 className="text-3xl tracking-tight text-white sm:text-4xl font-iceland">
                  {t("related")}
                </h2>
                <p className="mt-4 text-lg text-gray-400 font-inter">{t("relatedIntro")}</p>
              </div>

              <div className="mx-auto max-w-4xl grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-3">
                {relatedProjects.map((project) => (
                  <Link
                    key={project.name}
                    href={project.caseStudy!}
                    className="group rounded-2xl border border-gold/20 bg-gray-900/50 p-6 lg:p-8 shadow-lg shadow-black/20 transition duration-200 hover:border-gold/50 hover:bg-gold/5"
                  >
                    <h3 className="text-2xl text-white font-iceland group-hover:text-gold transition-colors">
                      {project.name}
                    </h3>
                    <p className="mt-3 text-gray-400 font-inter leading-7 line-clamp-3">
                      {project.description}
                    </p>
                    <span className="mt-4 inline-flex text-sm font-medium text-gold group-hover:underline font-inter">
                      {t("readCaseStudy")} &rarr;
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Related Services */}
        <section className="py-20 sm:py-28 bg-white/2">
          <div className="mx-auto max-w-7xl px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center mb-16">
              <h2 className="text-3xl tracking-tight text-white sm:text-4xl font-iceland">
                {t("relatedServices")}
              </h2>
            </div>

            <div className="mx-auto max-w-4xl grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-3">
              {relatedServices.map((related) => (
                <Link
                  key={related.id}
                  href={{ pathname: "/services/[slug]", params: { slug: offerSlug(related, locale) } }}
                  className="group rounded-2xl border border-gold/20 bg-gray-900/50 p-6 lg:p-8 shadow-lg shadow-black/20 transition duration-200 hover:border-gold/50 hover:bg-gold/5"
                >
                  <h3 className="text-2xl text-white font-iceland group-hover:text-gold transition-colors">
                    {related.title}
                  </h3>
                  <p className="mt-3 text-gray-400 font-inter leading-7 line-clamp-3">
                    {related.summary}
                  </p>
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <h2 className="text-3xl tracking-tight text-white sm:text-4xl font-iceland">
                {t("readyTitle")}
              </h2>
              <p className="mt-6 text-lg text-gray-400 font-inter">{t("readyText")}</p>
              <div className="mt-10">
                <Button href={primaryHref} size="lg">
                  <CalendarDaysIcon className="h-5 w-5" />
                  {service.cta}
                </Button>
              </div>
              <p className="mt-6 text-sm text-gray-400 font-inter">
                {common("orCall")}{" "}
                <a href={COMPANY.phoneHref} className="text-gold underline hover:text-gold/80">
                  {COMPANY.phoneDisplay}
                </a>
              </p>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
