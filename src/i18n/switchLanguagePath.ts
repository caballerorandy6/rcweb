import { localizePathname } from "./paths";
import { routing, type AppPathname, type Locale } from "./routing";
import { translateServiceSlug } from "./serviceSlugs";

/**
 * URL of the same page in another language, for the EN/ES switch. `path` is
 * the browser's path (`/es/sobre-mi`) or, while prerendering, the internal
 * one behind the rewrite (`/es/about`, `/en/about`). next-intl's `Link` would
 * write `/en/...` for the default language, which only exists as a redirect.
 * A path that is not a public page (a 404) leads to the home page.
 */
export function switchLanguagePath(path: string, target: Locale): string {
  const match = path.match(/^\/(en|es)(?=\/|$)/);
  const from = (match?.[1] ?? routing.defaultLocale) as Locale;
  const segments = splitPath(match ? path.slice(match[0].length) : path);

  for (const pathname of Object.keys(routing.pathnames) as AppPathname[]) {
    const entry = routing.pathnames[pathname];
    const localized = typeof entry === "string" ? entry : entry[from];
    const params = matchTemplate(localized, segments) ?? matchTemplate(pathname, segments);
    if (!params) continue;
    if (pathname === "/services/[slug]") params.slug = translateServiceSlug(params.slug, target);
    return localizePathname(pathname, target, params);
  }
  return localizePathname("/", target);
}

function splitPath(path: string): string[] {
  return path.split("/").filter(Boolean);
}

/** The params of a path that fits the template (`/blog/[slug]`), or null */
function matchTemplate(template: string, segments: string[]): Record<string, string> | null {
  const parts = splitPath(template);
  if (parts.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (const [i, part] of parts.entries()) {
    if (part.startsWith("[")) {
      try {
        params[part.slice(1, -1)] = decodeURIComponent(segments[i]);
      } catch {
        return null;
      }
    } else if (part !== segments[i]) return null;
  }
  return params;
}
