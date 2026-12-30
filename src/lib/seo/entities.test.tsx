import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getPublicGoogleReviews } = vi.hoisted(() => ({ getPublicGoogleReviews: vi.fn() }));
vi.mock("@/lib/googleReviews/queries", () => ({ getPublicGoogleReviews }));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "es",
  getTranslations: async () => (key: string) => key,
}));

import { JsonLdForArticle } from "@/components/seo/JsonLdForArticle";
import { JsonLdForLocalBusiness } from "@/components/seo/JsonLdForLocalBusiness";
import { offers } from "@/lib/data";
import { ORGANIZATION_ID, PERSON_ID, organizationNode, personNode } from "./entities";
import { serviceJsonLd } from "./serviceJsonLd";

const parse = (html: string) => JSON.parse(html.replace(/^<script[^>]*>|<\/script>$/g, ""));

beforeEach(() => {
  getPublicGoogleReviews.mockReset();
  getPublicGoogleReviews.mockResolvedValue({
    averageRating: 5,
    totalReviewCount: 9,
    syncedAt: new Date("2026-12-01"),
    reviews: [{ id: "1", author: "Ana", photoUrl: null, rating: 5, text: "Great", createTime: new Date("2026-11-01") }],
  });
});

describe("structured data graph", () => {
  it("gives an article the site's own author and publisher, readable without the home page", () => {
    const jsonLd = parse(
      renderToStaticMarkup(
        <JsonLdForArticle
          headline="A post"
          description="About it"
          image="https://www.rcweb.dev/a.png"
          datePublished="2026-01-01"
          dateModified="2026-01-02"
          url="https://www.rcweb.dev/es/blog/a-post"
          locale="es"
        />
      )
    );

    expect(jsonLd.author).toEqual(personNode("es"));
    expect(jsonLd.author.url).toContain("/es/sobre-mi");
    expect(jsonLd.publisher).toEqual(organizationNode);
    expect(jsonLd.publisher.name).toBeTruthy();
  });

  it("describes each service once per URL, provided by the same company", () => {
    const nodes = offers.flatMap((offer) => [serviceJsonLd(offer, "en"), serviceJsonLd(offer, "es")]);

    expect(new Set(nodes.map((node) => node["@id"])).size).toBe(offers.length * 2);
    for (const node of nodes) {
      expect(node["@id"]).toBe(`${node.url}#service`);
      expect(node.provider["@id"]).toBe(ORGANIZATION_ID);
    }
  });

  it("marks up the reviews only where the page shows them", async () => {
    const plain = parse(renderToStaticMarkup(await JsonLdForLocalBusiness({})));
    expect(plain).not.toHaveProperty("aggregateRating");
    expect(plain).not.toHaveProperty("review");
    expect(getPublicGoogleReviews).not.toHaveBeenCalled();

    const home = parse(renderToStaticMarkup(await JsonLdForLocalBusiness({ withReviews: true })));
    expect(home.aggregateRating).toMatchObject({ "@type": "AggregateRating" });
    expect(home.review).toHaveLength(1);
    for (const node of [plain, home]) {
      expect(node["@id"]).toBe(ORGANIZATION_ID);
      expect(node.founder["@id"]).toBe(PERSON_ID);
    }
  });
});
