import { siteConfig } from "@/config/site";
import { getAllPosts } from "@/lib/blog";
import { caseStudyShapes } from "@/lib/caseStudies";
import { COMPANY, SERVICE_AREA_CITIES, isZelleAvailable } from "@/lib/company";
import { faqs, offerPriceLabel, offers, offerSlug, processSteps, projects, testimonials } from "@/lib/data";
import { localizePathname } from "@/i18n/paths";
import type { AppPathname, Locale } from "@/i18n/routing";
import es from "@/messages/es.json";

/**
 * /llms.txt (https://llmstxt.org): a plain-text summary of the business for
 * AI assistants. Built from the same data as the pages (catalogue, case
 * studies, blog, routes, contact details), so a price, slug or post change
 * shows up here without editing it twice. Only the "About" prose is written
 * here; keep it in line with the Google Business Profile description.
 */

const url = (pathname: AppPathname, locale: Locale = "en", params?: Record<string, string>) =>
  `${siteConfig.baseUrl}${localizePathname(pathname, locale, params)}`;

const SOCIAL_LABELS: Record<keyof typeof siteConfig.social, string> = {
  linkedin: "LinkedIn",
  github: "GitHub",
  facebook: "Facebook",
  instagram: "Instagram",
  nextdoor: "Nextdoor",
  tiktok: "TikTok",
  youtube: "YouTube",
  yelp: "Yelp",
  x: "X",
  googleMaps: "Google Maps",
};

export type LlmsReview = { author: string; rating: number; text: string };

const fixedTestimonials: LlmsReview[] = testimonials.map((t) => ({
  author: t.company ? `${t.author}, ${t.company}` : t.author,
  rating: t.rating,
  text: t.content,
}));

const link = (label: string, href: string) => `[${label}](${href})`;

function servicesSection(): string[] {
  return offers.map((offer) => {
    const price = offerPriceLabel(offer);
    const range = offer.pricing === "from" ? ` (typically ${offer.range})` : `, ${offer.range.toLowerCase()}`;
    const support = offer.supportDays ? ` ${offer.supportDays} days of support.` : "";
    const delivery = offer.pricing === "from" ? ` Delivery: ${offer.duration}.` : "";
    const fixed = offer.checkout?.mode === "payment" ? " A landing page has a fixed price and can be paid on the site." : "";
    return `- ${link(offer.title, url("/services/[slug]", "en", { slug: offerSlug(offer, "en") }))} — ${price}${range}. ${offer.summary}${fixed}${delivery}${support}`;
  });
}

function portfolioSection(): string[] {
  const caseStudyBySite = new Map(
    Object.values(caseStudyShapes).map((shape) => [shape.siteUrl, shape.pathname] as const)
  );
  const clients = projects.filter((p) => !p.demo);
  const demos = projects.filter((p) => p.demo);
  const line = (p: (typeof projects)[number]) => {
    const caseStudy = p.url ? caseStudyBySite.get(p.url as `https://${string}`) : undefined;
    const study = caseStudy ? ` ${link("Case study", url(caseStudy))}` : "";
    return `- ${p.url ? link(p.name, p.url) : p.name} — ${p.description}${study}`;
  };
  return [
    "### Clients",
    "",
    ...clients.map(line),
    "",
    "### Demos (sample projects, not built for clients)",
    "",
    ...demos.map(line),
  ];
}

function blogSection(locale: Locale): string[] {
  return getAllPosts(locale).map((post) => `- ${link(post.title, url("/blog/[slug]", locale, { slug: post.slug }))}`);
}

function spanishSection(): string[] {
  const pages: [string, AppPathname][] = [
    ["Inicio", "/"],
    ["Servicios", "/services"],
    ["Desarrollador web en Houston", "/web-developer-houston-tx"],
    ["Páginas web para contratistas en Houston", "/contractor-websites-houston"],
    ["Páginas web para restaurantes y food trucks en Houston", "/restaurant-websites-houston"],
    ["Portafolio", "/projects-portfolio"],
    ["Sobre Randy", "/about"],
    ["Agendar una llamada", "/schedule"],
    ["Blog", "/blog"],
  ];
  return [
    ...pages.map(([label, pathname]) => `- ${link(label, url(pathname, "es"))}`),
    ...offers.map((offer) => `- ${link(es.Catalog.offers[offer.id].title, url("/services/[slug]", "es", { slug: offerSlug(offer, "es") }))}`),
    "",
    "Artículos en español:",
    "",
    ...blogSection("es"),
  ];
}

/** `reviews` are the Google reviews the home page shows; without them, its fixed testimonials */
export function buildLlmsTxt(reviews: LlmsReview[] = fixedTestimonials): string {
  const social = (Object.keys(SOCIAL_LABELS) as (keyof typeof SOCIAL_LABELS)[]).map(
    (name) => `- ${link(SOCIAL_LABELS[name], siteConfig.social[name])}`
  );
  const payment = isZelleAvailable()
    ? "Stripe (credit or debit card) or Zelle"
    : "Stripe (credit or debit card)";

  const lines = [
    `# ${siteConfig.siteName}`,
    "",
    `> ${siteConfig.description}`,
    "",
    "## About",
    "",
    `${siteConfig.siteName} is a one-person web development company based in Houston, Texas, founded by Randy Caballero in September 2022. It builds fast, custom websites and web applications for small service businesses (clinics, HVAC, home services, event rentals, salons) with booking, Stripe payments and local SEO built in. Most clients are in the Houston area; Randy also works with small businesses anywhere in the US through video calls, an online staging site and Stripe payments. Sites can be built in English and Spanish, written by a native speaker.`,
    "",
    `- ${link("Website", `${siteConfig.baseUrl}/`)}`,
    `- ${link("About Randy Caballero", url("/about"))}`,
    `- Phone: ${COMPANY.phone}`,
    `- Email: ${COMPANY.contactEmail}`,
    "- Location: Houston, TX, USA",
    "- Languages: English, Spanish",
    "- Founded: 2022",
    "",
    "## Founder",
    "",
    "Randy Caballero is a full-stack developer with 6+ years of experience in web development, including 4+ building React and Next.js applications. Through RC Web Solutions he has shipped 20+ production sites for small businesses, most of them in the Houston area, handling frontend, APIs, databases, deployment, analytics and paid acquisition. Previous roles: Software Developer at Atser Systems Inc. (Feb-Apr 2025) and Software Developer at Revature (2022).",
    "",
    `- ${link("LinkedIn profile", "https://www.linkedin.com/in/caballerorandy/")}`,
    "",
    "## Services and Pricing",
    "",
    `"From" prices are quoted after a short conversation about the scope. Payment is 50% to start and 50% on delivery, through ${payment}. Texas sales tax is added at checkout where it applies. Clients own the source code.`,
    "",
    ...servicesSection(),
    "",
    `- ${link("All services", url("/services"))}`,
    `- ${link("Web Developer in Houston TX", url("/web-developer-houston-tx"))}`,
    `- ${link("Websites for HVAC Companies and Contractors in Houston", url("/contractor-websites-houston"))}`,
    `- ${link("Websites for Restaurants and Food Trucks in Houston", url("/restaurant-websites-houston"))}`,
    "",
    "## Development Process",
    "",
    ...processSteps.map((step, i) => `${i + 1}. ${step.title} (${step.timing}) — ${step.description}`),
    "",
    "## Portfolio",
    "",
    `- ${link("Projects and case studies", url("/projects-portfolio"))}`,
    "",
    ...portfolioSection(),
    "",
    "## Client Reviews",
    "",
    ...reviews.flatMap((review) => [
      `"${review.text}" — ${review.author} (${review.rating} stars)`,
      "",
    ]),
    "## Areas Served",
    "",
    `${SERVICE_AREA_CITIES.join(", ")}, Texas. Remote projects anywhere in the US.`,
    "",
    "## Frequently Asked Questions",
    "",
    ...faqs.flatMap((faq) => [`Q: ${faq.question}`, `A: ${faq.answer}`, ""]),
    "## Blog",
    "",
    `Articles on web development, SEO and digital strategy for small business owners. ${link("Full blog", url("/blog"))}`,
    "",
    ...blogSection("en"),
    "",
    "## En español",
    "",
    "The whole site is also available in Spanish under /es.",
    "",
    ...spanishSection(),
    "",
    "## Contact",
    "",
    `- ${link("Schedule a free 30-minute consultation", url("/schedule"))}`,
    `- Phone: ${COMPANY.phone}`,
    `- Email: ${COMPANY.contactEmail}`,
    `- ${link("WhatsApp", COMPANY.whatsappHref.split("?")[0])}`,
    ...social,
    "",
    "## Legal",
    "",
    `- ${link("Privacy Policy", url("/privacy-policy"))}`,
    `- ${link("Terms of Service", url("/terms-of-service"))}`,
    `- ${link("Refund Policy", url("/refund-policy"))}`,
    `- ${link("Sitemap", `${siteConfig.baseUrl}/sitemap.xml`)}`,
    "",
  ];
  return lines.join("\n");
}
