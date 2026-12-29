import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/projectUrl", () => ({ SITE_BASE_URL: "https://www.rcweb.dev" }));

import { COMPANY, COMPANY_POSTAL_ADDRESS } from "@/lib/company";
import { unsubscribeUrl } from "@/lib/unsubscribe";
import { withCampaignFooter } from "./footer";

beforeAll(() => {
  vi.stubEnv("AUTH_SECRET", "test-secret");
});

const count = (text: string, part: string) => text.split(part).length - 1;

describe("withCampaignFooter", () => {
  it("adds the sender, the postal address and the unsubscribe link to a hand-written campaign", () => {
    const html = withCampaignFooter("<html><body><p>Hi</p></body></html>", "ana@example.com", "es");
    expect(html).toContain(COMPANY.name);
    expect(html).toContain(COMPANY_POSTAL_ADDRESS);
    expect(html).toContain(unsubscribeUrl("ana@example.com", "es"));
    expect(html.indexOf(COMPANY_POSTAL_ADDRESS)).toBeLessThan(html.indexOf("</body>"));
  });

  it("adds them at the end of a fragment", () => {
    const html = withCampaignFooter("<p>Hi</p>", "ana@example.com");
    expect(html.startsWith("<p>Hi</p>")).toBe(true);
    expect(html).toContain(COMPANY_POSTAL_ADDRESS);
    expect(html).toContain(unsubscribeUrl("ana@example.com"));
  });

  it("does not repeat the address of a template that already prints it", () => {
    const template = `<html><body><p>${COMPANY_POSTAL_ADDRESS}</p><a href="{{unsubscribe_url}}">Unsubscribe</a></body></html>`;
    const html = withCampaignFooter(template, "ana@example.com");
    expect(count(html, COMPANY_POSTAL_ADDRESS)).toBe(1);
    expect(count(html, unsubscribeUrl("ana@example.com"))).toBe(1);
  });

  it("prints a full postal address: street, city, state and ZIP", () => {
    expect(COMPANY_POSTAL_ADDRESS).toMatch(/^\d+ .+, .+, [A-Z]{2} \d{5}$/);
  });
});
