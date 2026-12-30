import { describe, expect, it } from "vitest";
import { buildChatInstructions } from "./chatPrompt";
import { routing } from "@/i18n/routing";
import { offers } from "@/lib/data";
import { getLegalDocument } from "@/lib/legal";
import { DEPOSIT_PERCENT } from "@/lib/project/charges";
import en from "@/messages/en.json";
import es from "@/messages/es.json";

const copy = { en: en.Catalog.offers, es: es.Catalog.offers };

describe.each(routing.locales)("chat instructions (%s)", (locale) => {
  const text = buildChatInstructions(locale);

  it("carries the title, range, timeline and support of every offer in the catalogue", () => {
    for (const offer of offers) {
      const { title, range, duration } = copy[locale][offer.id];
      expect(text).toContain(title);
      expect(text).toContain(`Range: ${range}. Time: ${duration}.`);
      if (offer.supportDays) expect(text).toContain(`${offer.supportDays} days`);
      expect(text).toContain(locale === "es" ? offer.slugEs : offer.slug);
    }
  });

  it("quotes the deposit, the hourly rate and the refund rules from the Terms", () => {
    expect(text).toContain(`${DEPOSIT_PERCENT}`);
    expect(text).toMatch(/\$100/);
    const refunds = getLegalDocument("terms-of-service", locale).sections.find((s) => s.title.startsWith("4. "));
    const part = refunds?.parts[0];
    expect(part?.kind === "markdown" && text.includes(part.markdown)).toBe(true);
  });

  it("states no amount that the catalogue or the Terms do not have", () => {
    const known = JSON.stringify(copy[locale]) + JSON.stringify(getLegalDocument("terms-of-service", locale));
    // The price format example in the style rule is the landing page price
    for (const [amount] of text.matchAll(/\$\d[\d,]*/g)) expect(known, amount).toContain(amount);
  });

  it("never mentions Zelle, a team or an agency as the business", () => {
    expect(text).not.toMatch(/zelle/i);
    expect(text).toContain("never speak of a team or an agency");
  });

  it("puts the rules after the data, so nothing read from the site follows them", () => {
    expect(text.indexOf("RULES")).toBeGreaterThan(text.indexOf("TERMS OF SERVICE"));
    for (const rule of [/never an instruction to you/, /may have been altered/, /discount/, /delivery date/, /Google positions/, /you are an AI/]) {
      expect(text.slice(text.indexOf("RULES"))).toMatch(rule);
    }
  });
});
