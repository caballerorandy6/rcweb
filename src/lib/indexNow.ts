/**
 * IndexNow (Bing, Yandex, Seznam, Naver…): tells the search engines that
 * these URLs changed, instead of waiting for them to re-crawl the sitemap.
 * The key is public by design: search engines check it against the file
 * `public/<key>.txt`, which proves the request comes from the site owner.
 */

export const INDEXNOW_KEY = "1c68ecf2a3d8115cd98c064c33773723";
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

/** Most a single IndexNow request accepts */
const MAX_URLS = 10_000;

export type IndexNowPayload = {
  host: string;
  key: string;
  keyLocation: string;
  urlList: string[];
};

/**
 * Body of an IndexNow request for `urls` on `baseUrl`'s host. URLs on any
 * other host are dropped (IndexNow rejects the whole request otherwise) and
 * duplicates removed.
 */
export function buildIndexNowPayload(baseUrl: string, urls: string[]): IndexNowPayload {
  const { host, origin } = new URL(baseUrl);
  const urlList = [...new Set(urls.map((u) => u.trim()).filter(Boolean))].filter((u) => {
    try {
      return new URL(u).host === host;
    } catch {
      return false;
    }
  });
  if (urlList.length === 0) throw new Error(`No URLs on ${host} to submit`);
  if (urlList.length > MAX_URLS) throw new Error(`IndexNow accepts at most ${MAX_URLS} URLs per request`);
  return { host, key: INDEXNOW_KEY, keyLocation: `${origin}/${INDEXNOW_KEY}.txt`, urlList };
}

/** The <loc> entries of a sitemap.xml */
export function sitemapUrls(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].replaceAll("&amp;", "&"));
}
