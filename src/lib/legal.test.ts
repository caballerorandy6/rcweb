import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getLegalDocument, LEGAL_DOCUMENTS, type LegalDocumentId } from "./legal";
import { routing } from "@/i18n/routing";
import { offers } from "@/lib/data";
import { isZelleAvailable } from "@/lib/company";
import { buildLlmsTxt } from "@/lib/llms";
import en from "@/messages/en.json";
import es from "@/messages/es.json";

const ids = Object.keys(LEGAL_DOCUMENTS) as LegalDocumentId[];

describe("legal documents", () => {
  for (const id of ids) {
    describe(id, () => {
      const docs = routing.locales.map((locale) => getLegalDocument(id, locale));
      const [english, ...others] = docs;

      it("parses in every language with a title, description and intro", () => {
        for (const doc of docs) {
          expect(doc.title).not.toBe("");
          expect(doc.description.length).toBeGreaterThan(50);
          expect(doc.intro.length).toBeGreaterThan(0);
          expect(doc.sections.length).toBeGreaterThan(5);
        }
      });

      it("keeps the same sections, anchors and slots in every translation", () => {
        const shape = (doc: (typeof docs)[number]) =>
          doc.sections.map((section) => ({
            id: section.id ?? null,
            parts: section.parts.map((part) => (part.kind === "slot" ? part.slot : "markdown")),
          }));
        for (const doc of others) {
          expect(shape(doc), doc.locale).toEqual(shape(english));
        }
      });

      it("links only to pages that exist in routing.pathnames", () => {
        for (const doc of docs) {
          const markdown = doc.sections
            .flatMap((section) => section.parts)
            .map((part) => (part.kind === "markdown" ? part.markdown : ""))
            .join("\n");
          for (const [, href] of markdown.matchAll(/\]\((\/[^)#]*)/g)) {
            expect(href in routing.pathnames, `${doc.locale}: ${href}`).toBe(true);
          }
        }
      });
    });
  }

  it("keeps the anchors the footer and the Google audit link to", () => {
    const privacy = getLegalDocument("privacy-policy", "en");
    const anchors = privacy.sections.map((section) => section.id).filter(Boolean);
    expect(anchors).toEqual(expect.arrayContaining(["cookies", "youtube"]));
  });

  it("lists the post-launch support of every quoted offer with the days of the catalogue", () => {
    const titles = { en: en.Catalog.offers, es: es.Catalog.offers };
    const unit = { en: "days", es: "días" };
    for (const locale of routing.locales) {
      const terms = fs.readFileSync(path.join(process.cwd(), "content/legal", locale, "terms-of-service.md"), "utf8");
      const listed = [...terms.matchAll(/^- \*\*(.+?):\*\* (\d+) (?:days|días)$/gm)].map(([line]) => line);
      const expected = offers
        .filter((offer) => offer.supportDays !== null)
        .map((offer) => ({ title: titles[locale][offer.id].title, days: offer.supportDays }));

      expect(listed, locale).toHaveLength(expected.length);
      for (const { title, days } of expected) {
        expect(
          listed.some((line) => line.startsWith(`- **${title}`) && line.endsWith(`:** ${days} ${unit[locale]}`)),
          `${locale}: ${title} ${days}`
        ).toBe(true);
      }
    }
  });

  it("quotes one hourly rate everywhere", () => {
    for (const locale of routing.locales) {
      const terms = fs.readFileSync(path.join(process.cwd(), "content/legal", locale, "terms-of-service.md"), "utf8");
      const rates = new Set([...terms.matchAll(/\$(\d+)(?: USD)?(?:\/| per | por )(?:hour|hora)/g)].map(([, rate]) => rate));
      expect([...rates], locale).toEqual(["100"]);
    }
  });

  it("does not mention Zelle to visitors while the option is switched off", () => {
    expect(isZelleAvailable()).toBe(false);
    for (const id of ids) {
      for (const locale of routing.locales) {
        const file = fs.readFileSync(path.join(process.cwd(), "content/legal", locale, `${id}.md`), "utf8");
        expect(file, `${locale}/${id}`).not.toMatch(/zelle/i);
      }
    }
    expect(buildLlmsTxt()).not.toMatch(/zelle/i);
    // Quote, Actions and Emails keep the strings of the switched-off flow and
    // the method label of a payment the admin records by hand
    const dormant = ["Quote", "Actions", "Emails"];
    for (const messages of [en, es]) {
      for (const [section, copy] of Object.entries(messages)) {
        if (dormant.includes(section)) continue;
        expect(JSON.stringify(copy), section).not.toMatch(/zelle/i);
      }
    }
  });

  it("places the analytics switch in the privacy policy only", () => {
    const hasSlot = (id: LegalDocumentId) =>
      getLegalDocument(id, "en").sections.some((section) =>
        section.parts.some((part) => part.kind === "slot" && part.slot === "analytics-opt-out")
      );
    expect(hasSlot("privacy-policy")).toBe(true);
    expect(hasSlot("terms-of-service")).toBe(false);
    expect(hasSlot("refund-policy")).toBe(false);
  });
});
