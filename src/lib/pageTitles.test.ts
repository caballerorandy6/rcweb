import { describe, expect, it } from "vitest";
import { getAllPosts } from "@/lib/blog";
import { servicePageShapes, servicePageValues, fillServicePageCopy, offers, type ServicePageCopy } from "@/lib/data";
import { MAX_TITLE_LENGTH, pageTitle } from "@/utils/genPageMetadata";
import en from "@/messages/en.json";
import es from "@/messages/es.json";

/** Left as they are on purpose: these pages already earn their clicks with these titles */
const KEPT = [
  en.Services.pages.maintenance.metaTitle,
  es.Services.pages.maintenance.metaTitle,
  "¿Cuánto cuesta el mantenimiento de una página web en Houston? (2026)",
];

/** Every `metadata.title`, `home.title` and `metaTitle` in a dictionary, with its path */
function titlesIn(node: unknown, path: string): [string, string][] {
  if (!node || typeof node !== "object") return [];
  return Object.entries(node).flatMap(([key, value]): [string, string][] => {
    const here = `${path}.${key}`;
    if (typeof value === "string") {
      return key === "metaTitle" || key === "siteTitle" || /(metadata|Metadata\.home)\.title$/.test(here) ? [[here, value]] : [];
    }
    return titlesIn(value, here);
  });
}

const titles: [string, string][] = [
  ...titlesIn(en, "en"),
  ...titlesIn(es, "es"),
  ...(["en", "es"] as const).flatMap((locale) =>
    getAllPosts(locale).map((post): [string, string] => [`${locale}/blog/${post.slug}`, post.metaTitle ?? post.title])
  ),
];

describe("page titles", () => {
  it("finds the titles of pages, services, case studies and posts", () => {
    expect(titles.length).toBeGreaterThan(80);
  });

  it.each(titles.filter(([, title]) => !KEPT.includes(title)))("%s fits in a search result", (_path, title) => {
    expect(pageTitle(title).length, pageTitle(title)).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
  });

  it("adds the brand only when it fits, and never twice", () => {
    expect(pageTitle("Your Quote")).toBe("Your Quote | RC Web Solutions");
    expect(pageTitle("RC Web Solutions | Websites")).toBe("RC Web Solutions | Websites");
    expect(pageTitle("x".repeat(60))).toBe("x".repeat(60));
  });
});

describe.each([["en", en], ["es", es]] as const)("service page questions (%s)", (_locale, messages) => {
  const maintenance = offers.find((offer) => offer.id === "maintenance")!;

  it.each(servicePageShapes.map((shape) => shape.offerId))("%s answers with catalogue figures and leaves no marker", (id) => {
    const offer = { ...offers.find((o) => o.id === id)!, ...messages.Catalog.offers[id] };
    const page = fillServicePageCopy(messages.Services.pages[id] as ServicePageCopy, servicePageValues(offer, maintenance));

    expect(page.faqs?.length).toBeGreaterThanOrEqual(5);
    const text = JSON.stringify([page.faqs, page.comparison]);
    expect(text).not.toMatch(/\{\w+\}/);
    expect(text).not.toContain("undefined");
    if (offer.supportDays) expect(text).toContain(`${offer.supportDays} `);
  });
});
