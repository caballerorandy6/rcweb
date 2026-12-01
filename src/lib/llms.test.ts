import { describe, expect, it } from "vitest";
import { buildLlmsTxt } from "./llms";
import { offerPriceLabel, offers } from "@/lib/data";
import { getAllPosts } from "@/lib/blog";
import { SERVICE_AREA_CITIES } from "@/lib/company";

describe("llms.txt", () => {
  const text = buildLlmsTxt();

  it("lists every offer with the catalogue price and its service page in both languages", () => {
    for (const offer of offers) {
      expect(text).toContain(`/services/${offer.slug}) — ${offerPriceLabel(offer)}`);
      expect(text).toContain(`/es/servicios/${offer.slugEs})`);
    }
  });

  it("links every post, and the Spanish ones under /es", () => {
    for (const post of getAllPosts("en")) expect(text).toContain(`/blog/${post.slug})`);
    for (const post of getAllPosts("es")) expect(text).toContain(`/es/blog/${post.slug})`);
  });

  it("names the Google Business Profile service area", () => {
    for (const city of SERVICE_AREA_CITIES) expect(text).toContain(city);
  });

  it("describes the business by place and type, never by the ethnicity of its clients", () => {
    // Proper names such as "Clínica Hispana Airline" are fine; descriptions are not
    const withoutNames = text.replace(/Cl[ií]nica Hispana/g, "");
    expect(withoutNames).not.toMatch(/latino|hispanic|hispano/i);
  });

  it("uses only absolute links on the canonical host or external sites", () => {
    const links = [...text.matchAll(/\]\((.*?)\)/g)].map((m) => m[1]);
    expect(links.length).toBeGreaterThan(30);
    for (const href of links) expect(href, href).toMatch(/^https:\/\//);
    expect(text).not.toContain("https://rcweb.dev");
  });
});
