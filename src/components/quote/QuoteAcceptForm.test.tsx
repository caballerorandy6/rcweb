import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// The key stands for the message, so the markup shows which texts are rendered
vi.mock("next-intl", () => ({
  useTranslations: () => Object.assign((key: string) => key, { rich: (key: string) => key }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/actions/quotes/acceptQuoteAction", () => ({ acceptQuoteAction: vi.fn() }));
vi.mock("@/actions/quotes/requestZellePaymentAction", () => ({ requestZellePaymentAction: vi.fn() }));

import QuoteAcceptForm from "./QuoteAcceptForm";
import { isZelleAvailable } from "@/lib/company";

const render = (zelleAvailable: boolean) =>
  renderToStaticMarkup(
    <QuoteAcceptForm token="token" depositAmount={125000} zelleAvailable={zelleAvailable} zelleRequested={false} />
  );

describe("QuoteAcceptForm", () => {
  it("offers only the card deposit with the Zelle setting the site ships (off)", () => {
    // What /quote/[token] passes: zelleAvailable={isZelleAvailable()}
    const html = render(isZelleAvailable());
    expect(html).toContain("accept");
    expect(html).not.toMatch(/zelle/i);
  });

  it("would offer Zelle again if a contact were configured", () => {
    expect(render(true)).toContain("zelleAsk");
  });
});
