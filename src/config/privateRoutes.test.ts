import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PRIVATE_PATHNAMES,
  PUBLIC_DYNAMIC_PATHNAMES,
  privatePathTemplates,
  privateRouteSources,
} from "./privateRoutes";
import { routing } from "@/i18n/routing";

// A private page's URL is the customer's credential. These tests keep the
// three places that protect it from drifting apart: the folder without
// analytics, the list (referrer header, Sentry masking) and the routing table.

const PRIVATE_DIR = "src/app/(private)/[locale]";
const SITE_DIR = "src/app/[locale]";
const read = (...parts: string[]) => readFileSync(join(process.cwd(), ...parts), "utf8");

/** Route of every page.tsx under a folder, e.g. `/quote/[token]` */
function pagesOf(dir: string, route = ""): string[] {
  return readdirSync(join(process.cwd(), dir)).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(join(process.cwd(), path)).isDirectory()) return pagesOf(path, `${route}/${name}`);
    return name === "page.tsx" ? [route || "/"] : [];
  });
}

const privatePages = pagesOf(PRIVATE_DIR);
const sitePages = pagesOf(SITE_DIR);
const sorted = (list: readonly string[]) => [...list].sort();

describe("private pages", () => {
  it("are exactly the pages under app/(private)/[locale]", () => {
    // A page added to the folder must be listed (and so masked in Sentry and
    // sent with no-referrer); a listed page must live in the folder (and so
    // load no analytics)
    expect(sorted(privatePages)).toEqual(sorted(PRIVATE_PATHNAMES));
  });

  it("are never also served from the public site", () => {
    for (const pathname of PRIVATE_PATHNAMES) expect(sitePages).not.toContain(pathname);
  });

  it("have a root layout of their own, apart from the public one", () => {
    // Two root layouts are what makes Next.js do a full page load between a
    // public page and a private one. A layout.tsx directly in app/ or in
    // app/(private)/ would sit above both and turn it into a client-side
    // navigation, with the Google tag still running.
    expect(existsSync(join(process.cwd(), PRIVATE_DIR, "layout.tsx"))).toBe(true);
    expect(existsSync(join(process.cwd(), SITE_DIR, "layout.tsx"))).toBe(true);
    for (const shared of ["src/app/layout.tsx", "src/app/(private)/layout.tsx"]) {
      expect(existsSync(join(process.cwd(), shared)), shared).toBe(false);
    }
  });

  it("classify every page with a parameter in its URL as private or public content", () => {
    // A new /something/[token] fails here until someone decides: a credential
    // goes to PRIVATE_PATHNAMES and under app/(private); a slug, to
    // PUBLIC_DYNAMIC_PATHNAMES
    const dynamic = Object.keys(routing.pathnames).filter((pathname) => pathname.includes("["));
    const classified: readonly string[] = [...PRIVATE_PATHNAMES, ...PUBLIC_DYNAMIC_PATHNAMES];
    expect(dynamic.filter((pathname) => !classified.includes(pathname))).toEqual([]);

    const dynamicSitePages = sitePages.filter((route) => route.includes("[") && route !== "/[...rest]");
    expect(sorted(dynamicSitePages)).toEqual(sorted(PUBLIC_DYNAMIC_PATHNAMES));
  });

  it("have a translated URL for every template that gets masked", () => {
    expect(privatePathTemplates()).toEqual(
      expect.arrayContaining(["/quote/[token]", "/presupuesto/[token]", "/pago-exitoso", "/cancelar-suscripcion"])
    );
  });
});

describe("the private root layout", () => {
  const layout = read(PRIVATE_DIR, "layout.tsx");
  const body = read("src/components/layout/LocaleBody.tsx");

  it("loads no analytics, ad pixel or visit tracker", () => {
    for (const code of [layout, body]) {
      expect(code).not.toMatch(/next\/script|googletagmanager|gtag|fbq|lintrk/);
      expect(code).not.toMatch(/from "@\/components\/tracking\//);
      expect(code).not.toMatch(/from "@\/lib\/(analytics|linkedin|phoneConversion)"/);
    }
    expect(layout).not.toContain("trackers=");
  });

  it("keeps its pages' addresses out of the referrer and out of search engines", () => {
    expect(layout).toContain('<meta name="referrer" content="no-referrer" />');
    expect(layout).toMatch(/index: false, follow: false/);
  });

  it("has no component that sends an event to Google, Meta or LinkedIn", () => {
    // Everything the private pages render, followed through its imports
    const seen = new Set<string>();
    const queue = privatePages.map((route) => `${PRIVATE_DIR}${route}/page.tsx`);
    queue.push("src/components/layout/LocaleBody.tsx");
    const offenders: string[] = [];

    const resolve = (specifier: string): string | undefined => {
      const base = join("src", specifier.slice(2));
      return [`${base}.tsx`, `${base}.ts`, join(base, "index.ts"), join(base, "index.tsx")].find((file) =>
        existsSync(join(process.cwd(), file))
      );
    };

    while (queue.length > 0) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      const code = read(file);
      // Shared chrome (header, footer, contact bar) may import a tracker for a
      // click handler; with no tag loaded those calls do nothing. What must
      // not happen is a private page or its own components calling one.
      const isChrome = /^src\/components\/(layout|sections|ui|forms|chat)\//.test(file);
      if (!isChrome && /from "@\/(components\/tracking\/|lib\/(analytics|linkedin|phoneConversion)")/.test(code)) {
        offenders.push(file);
      }
      for (const [, specifier] of code.matchAll(/from "(@\/(?:components|app)\/[^"]+)"/g)) {
        const next = resolve(specifier);
        if (next && !/^src\/components\/(layout|sections|ui|forms|chat)\//.test(next)) queue.push(next);
      }
    }

    expect(seen.size).toBeGreaterThan(privatePages.length);
    expect(offenders).toEqual([]);
  });
});

describe("Referrer-Policy", () => {
  it("is no-referrer for the public URL of every private page, in both languages", () => {
    const sources = privateRouteSources();
    expect(sources).toHaveLength(PRIVATE_PATHNAMES.length * routing.locales.length);
    expect(sources).toEqual(
      expect.arrayContaining([
        "/quote/:token",
        "/es/presupuesto/:token",
        "/project/:accessToken",
        "/es/pagar/:token",
        "/payment-success",
        "/es/cancelar-suscripcion",
      ])
    );
    const config = read("next.config.ts");
    expect(config).toMatch(/privateRouteSources\(\)\.map/);
    expect(config).toContain('{ key: "Referrer-Policy", value: "no-referrer" }');
  });
});

describe("Sentry", () => {
  it("masks private URLs before sending, in the three runtimes", () => {
    for (const file of ["sentry.server.config.ts", "sentry.edge.config.ts", "src/instrumentation-client.ts"]) {
      expect(read(file), file).toMatch(/beforeSend: scrubPrivateData/);
    }
  });
});
