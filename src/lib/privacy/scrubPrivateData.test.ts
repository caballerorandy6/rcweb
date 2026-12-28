import { describe, expect, it } from "vitest";
import { maskPrivateUrls, scrubPrivateData } from "./scrubPrivateData";
import { PRIVATE_PATHNAMES } from "@/config/privateRoutes";
import { localizePathname } from "@/i18n/paths";
import { routing } from "@/i18n/routing";

const SECRET = "8f3c1d52-77aa-4e0b-9c1e-5b6f0a1d2e3f";
const QUERY = "?session_id=cs_live_a1B2c3&email=ana%40example.com&code=AB12CD";
const params = { token: SECRET, accessToken: SECRET };

describe("maskPrivateUrls", () => {
  for (const pathname of PRIVATE_PATHNAMES) {
    for (const locale of routing.locales) {
      const url = localizePathname(pathname, locale, params) + QUERY;
      const masked = localizePathname(pathname, locale, { token: "[token]", accessToken: "[accessToken]" });

      it(`sends ${locale} ${pathname} as its route, without the query`, () => {
        // encodeURIComponent in localizePathname escapes the brackets
        const expected = decodeURIComponent(masked);
        expect(maskPrivateUrls(url)).toBe(expected);
        expect(maskPrivateUrls(`https://www.rcweb.dev${url}`)).toBe(`https://www.rcweb.dev${expected}`);
        expect(maskPrivateUrls(`GET ${url} failed`)).toBe(`GET ${expected} failed`);
      });
    }

    it(`masks the internal path of ${pathname} behind every locale prefix`, () => {
      const internal = pathname.replace(/\[\w+\]/g, SECRET);
      for (const locale of routing.locales) {
        const masked = maskPrivateUrls(`/${locale}${internal}${QUERY}`);
        expect(masked).toBe(`/${locale}${pathname}`);
      }
    });
  }

  it("leaves nothing of the token, the session, the email or the code in any private URL", () => {
    for (const pathname of PRIVATE_PATHNAMES) {
      for (const locale of routing.locales) {
        const masked = maskPrivateUrls(`https://www.rcweb.dev${localizePathname(pathname, locale, params)}${QUERY}#top`);
        expect(masked).not.toContain(SECRET);
        expect(masked).not.toMatch(/cs_live|example\.com|AB12CD/);
      }
    }
  });

  it("is stable when applied twice", () => {
    const once = maskPrivateUrls(`/quote/${SECRET}?a=1 and /es/proyecto/${SECRET}`);
    expect(once).toBe("/quote/[token] and /es/proyecto/[accessToken]");
    expect(maskPrivateUrls(once)).toBe(once);
  });

  it("redacts credentials in the query of any other URL", () => {
    expect(maskPrivateUrls("/api/unsubscribe?email=ana%40example.com&token=abc123&lang=es")).toBe(
      "/api/unsubscribe?email=[redacted]&token=[redacted]&lang=es"
    );
    expect(maskPrivateUrls("https://www.rcweb.dev/api/invoice/INV-2026-001?token=abc123")).toBe(
      "https://www.rcweb.dev/api/invoice/INV-2026-001?token=[redacted]"
    );
    expect(maskPrivateUrls("/tools/tiktok/api/callback?code=xyz&state=1")).toBe(
      "/tools/tiktok/api/callback?code=[redacted]&state=1"
    );
    expect(maskPrivateUrls("session_id=cs_test_1&subscription=true")).toBe("session_id=[redacted]&subscription=true");
  });

  it("leaves public URLs and source file paths alone", () => {
    for (const text of [
      "/services/web-design-houston?plan=basic",
      "https://www.rcweb.dev/es/blog/un-articulo",
      "/manage-subscription?error=expired",
      "/final-payment?error=invalid-link",
      "/payment-successful",
      "webpack-internal:///(rsc)/./src/lib/quote/sendQuote.ts",
      "/var/task/.next/server/app/(private)/[locale]/project/[accessToken]/page.js",
      "src/lib/project/charges.ts",
    ]) {
      expect(maskPrivateUrls(text), text).toBe(text);
    }
  });
});

describe("scrubPrivateData", () => {
  it("masks every place a Sentry event keeps the address", () => {
    const quote = `https://www.rcweb.dev/quote/${SECRET}`;
    const event = {
      message: `Checkout failed on /es/presupuesto/${SECRET}`,
      transaction: "/quote/[token]",
      request: {
        url: `${quote}?utm_source=email`,
        query_string: "session_id=cs_live_a1B2c3&subscription=true",
        headers: { Referer: `https://www.rcweb.dev/project/${SECRET}`, "user-agent": "Mozilla/5.0" },
      },
      tags: { url: quote, feature: "quotes" },
      extra: { sessionId: "cs_live_kept_on_purpose", email: "ana@example.com", code: "P2002" },
      breadcrumbs: [
        { category: "navigation", data: { from: `/quote/${SECRET}`, to: "/terms-of-service" } },
        { category: "fetch", data: { url: `/api/unsubscribe?email=ana%40example.com&token=abc`, status_code: 500 } },
      ],
      exception: {
        values: [
          {
            type: "Error",
            value: `Quote not found: ${quote}`,
            stacktrace: { frames: [{ filename: "app:///_next/server/app/(private)/[locale]/quote/[token]/page.js", lineno: 12 }] },
          },
        ],
      },
    };

    const scrubbed = scrubPrivateData(event);

    expect(scrubbed).toBe(event); // in place: Sentry gets the object it handed over
    expect(JSON.stringify(scrubbed)).not.toContain(SECRET);
    expect(JSON.stringify(scrubbed)).not.toMatch(/cs_live_a1B2c3|example\.com/);
    expect(scrubbed.request).toEqual({
      url: "https://www.rcweb.dev/quote/[token]",
      query_string: "session_id=[redacted]&subscription=true",
      headers: { Referer: "https://www.rcweb.dev/project/[accessToken]", "user-agent": "Mozilla/5.0" },
    });
    expect(scrubbed.tags).toEqual({ url: "https://www.rcweb.dev/quote/[token]", feature: "quotes" });
    expect(scrubbed.message).toBe("Checkout failed on /es/presupuesto/[token]");
    expect(scrubbed.breadcrumbs[0].data).toEqual({ from: "/quote/[token]", to: "/terms-of-service" });
    expect(scrubbed.breadcrumbs[1].data).toEqual({ url: "/api/unsubscribe?email=[redacted]&token=[redacted]", status_code: 500 });
    expect(scrubbed.exception.values[0].value).toBe("Quote not found: https://www.rcweb.dev/quote/[token]");
    // What makes a report useful stays: the stack, error codes, and the
    // payment session reference the Privacy Policy says We send
    expect(scrubbed.exception.values[0].stacktrace.frames[0]).toEqual({
      filename: "app:///_next/server/app/(private)/[locale]/quote/[token]/page.js",
      lineno: 12,
    });
    expect(scrubbed.extra).toEqual({ sessionId: "cs_live_kept_on_purpose", email: "[redacted]", code: "P2002" });
  });

  it("redacts a query sent as an object or as pairs", () => {
    expect(scrubPrivateData({ query_string: { session_id: "cs_1", plan: "basic" } })).toEqual({
      query_string: { session_id: "[redacted]", plan: "basic" },
    });
    expect(scrubPrivateData({ query_string: [["token", "abc"], ["lang", "es"]] })).toEqual({
      query_string: [["token", "[redacted]"], ["lang", "es"]],
    });
  });

  it("survives values that are not plain data", () => {
    const error = new Error(`/quote/${SECRET}`);
    const cyclic: Record<string, unknown> = { error, nothing: null, count: 3 };
    cyclic.self = cyclic;
    expect(() => scrubPrivateData(cyclic)).not.toThrow();
    expect(cyclic.error).toBe(error);
  });
});
