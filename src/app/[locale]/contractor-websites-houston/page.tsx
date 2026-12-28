import Button from "@/components/ui/Button";
import BackLink from "@/components/ui/BackLink";
import { JsonLdForBreadcrumb } from "@/components/seo/JsonLdForBreadcrumb";
import { JsonLdForFaq } from "@/components/seo/JsonLdForFaq";
import { siteConfig } from "@/config/site";
import { Link } from "@/i18n/navigation";
import { localizePathname } from "@/i18n/paths";
import type { Locale } from "@/i18n/routing";
import { getLocalizedCatalog } from "@/lib/catalog";
import { COMPANY, SERVICE_AREA_CITIES } from "@/lib/company";
import { offerPriceLabel, offerSlug } from "@/lib/data";
import type { OfferId } from "@/lib/offerIds";
import { localizedBreadcrumbs } from "@/lib/seo/breadcrumbs";
import { genPageMetadata } from "@/utils/genPageMetadata";
import {
  CalendarDaysIcon,
  ChatBubbleLeftRightIcon,
  CheckCircleIcon,
  ClipboardDocumentListIcon,
  DevicePhoneMobileIcon,
  MapPinIcon,
  PhoneIcon,
  PhotoIcon,
  RocketLaunchIcon,
  StarIcon,
  WrenchScrewdriverIcon,
  XCircleIcon,
} from "@heroicons/react/24/outline";
import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { serializeJsonLd } from "@/lib/seo/jsonLd";

type Props = PageProps<"/[locale]/contractor-websites-houston">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const t = await getTranslations({ locale, namespace: "Contractors" });
  return genPageMetadata({
    title: t("metadata.title"),
    description: t("metadata.description"),
    locale,
    pathname: "/contractor-websites-houston",
  });
}

// Icons of the "what a contractor website needs" cards, in the order of Contractors.needs
const needIcons = [
  DevicePhoneMobileIcon,
  ClipboardDocumentListIcon,
  PhotoIcon,
  MapPinIcon,
  StarIcon,
  RocketLaunchIcon,
];

// Contractor clients shown as proof; the copy is Contractors.proof.<id>
const proofProjects = [
  { id: "gsmactx", name: "GSM A/C & General Contractor", caseStudy: "/case-study/gsmactx" },
  { id: "leosHomeExperts", name: "Leo's Home Experts", caseStudy: "/case-study/leos-home-experts" },
] as const;

// Offers a contractor usually needs, in this order; prices come from the catalogue
const pricedOffers: OfferId[] = ["business-website", "website-redesign", "admin-dashboard", "maintenance"];

export default async function ContractorWebsitesPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const [t, common, { offers, priceLabels }, crumbs] = await Promise.all([
    getTranslations("Contractors"),
    getTranslations("Common"),
    getLocalizedCatalog(locale),
    localizedBreadcrumbs(locale, [
      { key: "home", pathname: "/" },
      { key: "contractors", pathname: "/contractor-websites-houston" },
    ]),
  ]);

  const problems = t.raw("problems") as string[];
  const needs = (t.raw("needs") as { title: string; description: string }[]).map((need, i) => ({
    ...need,
    icon: needIcons[i] ?? WrenchScrewdriverIcon,
  }));
  const pricing = pricedOffers
    .map((id) => offers.find((offer) => offer.id === id))
    .filter((offer) => offer !== undefined);
  const duration = (id: OfferId) => offers.find((offer) => offer.id === id)?.duration ?? "";
  const faqs = (t.raw("faqs") as { question: string; answer: string }[]).map((faq) => ({
    question: faq.question,
    answer: faq.answer
      .replace("{website}", duration("business-website"))
      .replace("{redesign}", duration("website-redesign")),
  }));

  const pageUrl = `${siteConfig.baseUrl}${localizePathname("/contractor-websites-houston", locale)}`;
  const serviceJsonLd = {
    "@context": "https://schema.org",
    "@type": "Service",
    name: `${t("title")} ${t("titleHighlight")}`,
    description: t("metadata.description"),
    url: pageUrl,
    serviceType: "Website design for contractors",
    audience: { "@type": "BusinessAudience", name: "HVAC, remodeling and home service companies" },
    provider: {
      "@type": "ProfessionalService",
      name: siteConfig.siteName,
      url: siteConfig.baseUrl,
      telephone: "+1-346-375-7534",
    },
    areaServed: SERVICE_AREA_CITIES.map((city) => ({ "@type": "City", name: `${city}, TX` })),
  };

  return (
    <>
      <JsonLdForBreadcrumb itemList={crumbs} />
      <JsonLdForFaq faqs={faqs} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(serviceJsonLd) }}
      />

      <div className="bg-gray-950">
        <BackLink href="/" label={common("backToHome")} />

        {/* Hero */}
        <section className="relative pt-8 pb-20 sm:pt-12 sm:pb-28">
          <div className="absolute inset-0 bg-linear-to-b from-gold/5 via-transparent to-transparent" />
          <div className="relative mx-auto max-w-7xl px-6 lg:px-8">
            <div className="mx-auto max-w-3xl text-center">
              <div className="inline-flex items-center gap-2 rounded-full bg-gold/10 px-4 py-1.5 text-sm font-medium text-gold mb-8">
                <WrenchScrewdriverIcon className="h-4 w-4" />
                {t("badge")}
              </div>
              <h1 className="text-4xl tracking-tight text-white sm:text-6xl font-iceland text-balance">
                {t("title")} <span className="text-gold">{t("titleHighlight")}</span>
              </h1>
              <p className="mt-6 text-lg leading-8 text-gray-300 font-inter">{t("intro")}</p>
              <div className="mt-10 flex flex-col sm:flex-row gap-4 justify-center">
                <Button href="/schedule" size="lg">
                  <CalendarDaysIcon className="h-5 w-5" />
                  {t("bookCall")}
                </Button>
                <Button href={COMPANY.phoneHref} variant="secondary">
                  <PhoneIcon className="h-5 w-5" />
                  {COMPANY.phoneDisplay}
                </Button>
              </div>
            </div>
          </div>
        </section>

        {/* Problems */}
        <section className="py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center mb-12">
              <h2 className="text-3xl tracking-tight text-white sm:text-4xl font-iceland">
                {t("problemsTitle")}
              </h2>
            </div>
            <ul className="mx-auto max-w-3xl">
              {problems.map((problem) => (
                <li key={problem} className="flex gap-4 py-4 border-b border-white/5 last:border-b-0">
                  <XCircleIcon className="h-6 w-6 shrink-0 text-gold/70" />
                  <p className="text-gray-300 font-inter leading-7">{problem}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* What a contractor website needs */}
        <section className="py-20 sm:py-28 bg-white/2">
          <div className="mx-auto max-w-7xl px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center mb-16">
              <h2 className="text-3xl tracking-tight text-white sm:text-4xl font-iceland">
                {t("needsTitle")}
              </h2>
            </div>
            <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-3">
              {needs.map((need) => (
                <div
                  key={need.title}
                  className="rounded-2xl border border-gold/20 bg-gray-900/50 p-6 lg:p-8 shadow-lg shadow-black/20"
                >
                  <need.icon className="h-8 w-8 text-gold mb-4" />
                  <h3 className="text-2xl text-white font-iceland">{need.title}</h3>
                  <p className="mt-3 text-gray-400 font-inter leading-7">{need.description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Proof: contractor clients */}
        <section className="py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center mb-16">
              <h2 className="text-3xl tracking-tight text-white sm:text-4xl font-iceland">
                {t("proofTitle")}
              </h2>
              <p className="mt-4 text-lg text-gray-400 font-inter">{t("proofIntro")}</p>
            </div>
            <div className="mx-auto max-w-5xl grid grid-cols-1 gap-8 md:grid-cols-2">
              {proofProjects.map((project) => (
                <Link
                  key={project.id}
                  href={project.caseStudy}
                  className="group flex flex-col rounded-2xl border border-gold/20 bg-gray-900/50 p-6 lg:p-8 shadow-lg shadow-black/20 transition duration-200 hover:border-gold/50 hover:bg-gold/5"
                >
                  <span className="text-sm font-medium text-gold/70 font-inter">
                    {t(`proof.${project.id}.industry`)}
                  </span>
                  <h3 className="mt-2 text-2xl text-white font-iceland group-hover:text-gold transition-colors">
                    {project.name}
                  </h3>
                  <p className="mt-3 text-gray-400 font-inter leading-7">{t(`proof.${project.id}.result`)}</p>
                  <blockquote className="mt-4 border-l-2 border-gold/40 pl-4 text-gray-300 font-inter italic">
                    &ldquo;{t(`proof.${project.id}.quote`)}&rdquo;
                  </blockquote>
                  <span className="mt-auto pt-6 inline-flex text-sm font-medium text-gold group-hover:underline font-inter">
                    {t("readCaseStudy")} &rarr;
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section className="py-20 sm:py-28 bg-white/2">
          <div className="mx-auto max-w-7xl px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center mb-16">
              <h2 className="text-3xl tracking-tight text-white sm:text-4xl font-iceland">
                {t("pricingTitle")}
              </h2>
              <p className="mt-4 text-lg text-gray-400 font-inter">{t("pricingIntro")}</p>
            </div>
            <div className="mx-auto max-w-4xl grid grid-cols-1 gap-8 sm:grid-cols-2">
              {pricing.map((offer) => (
                <Link
                  key={offer.id}
                  href={{ pathname: "/services/[slug]", params: { slug: offerSlug(offer, locale) } }}
                  className="group rounded-2xl border border-gold/20 bg-gray-900/50 p-6 lg:p-8 shadow-lg shadow-black/20 transition duration-200 hover:border-gold/50 hover:bg-gold/5"
                >
                  <h3 className="text-2xl text-white font-iceland group-hover:text-gold transition-colors">
                    {offer.title}
                  </h3>
                  <p className="mt-2 text-2xl font-iceland text-gold">{offerPriceLabel(offer, priceLabels)}</p>
                  <p className="mt-3 text-gray-400 font-inter leading-7">
                    {t(`pricingNotes.${offer.id}`)}
                  </p>
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* Service area */}
        <section className="py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center mb-12">
              <h2 className="text-3xl tracking-tight text-white sm:text-4xl font-iceland">
                {t("areasTitle")}
              </h2>
              <p className="mt-4 text-lg text-gray-400 font-inter">{t("areasText")}</p>
            </div>
            <ul className="flex flex-wrap justify-center gap-3">
              {SERVICE_AREA_CITIES.map((city) => (
                <li
                  key={city}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-gray-300 font-inter"
                >
                  <MapPinIcon className="h-3.5 w-3.5 text-gold/70" />
                  {city}
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* FAQ */}
        <section className="py-20 sm:py-28 bg-white/2">
          <div className="mx-auto max-w-7xl px-6 lg:px-8">
            <div className="mx-auto max-w-3xl">
              <h2 className="text-3xl tracking-tight text-white sm:text-4xl font-iceland text-center mb-12">
                {t("faqTitle")}
              </h2>
              <dl className="space-y-10">
                {faqs.map((faq) => (
                  <div key={faq.question}>
                    <dt className="flex gap-3 text-2xl text-white font-iceland">
                      <ChatBubbleLeftRightIcon className="mt-1 h-6 w-6 shrink-0 text-gold/70" />
                      {faq.question}
                    </dt>
                    <dd className="mt-3 pl-9 text-gray-300 font-inter leading-8">{faq.answer}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <CheckCircleIcon className="mx-auto h-10 w-10 text-gold mb-6" />
              <h2 className="text-3xl tracking-tight text-white sm:text-4xl font-iceland">{t("ctaTitle")}</h2>
              <p className="mt-6 text-lg text-gray-400 font-inter">{t("ctaText")}</p>
              <div className="mt-10 flex flex-col sm:flex-row gap-4 justify-center">
                <Button href="/schedule" size="lg">
                  <CalendarDaysIcon className="h-5 w-5" />
                  {t("bookCall")}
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
