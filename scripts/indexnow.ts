/**
 * Tells Bing and the other IndexNow engines about changed pages.
 *
 *   npm run indexnow                      # every URL in the live sitemap
 *   npm run indexnow -- <url> [<url> …]   # only these
 *
 * Run it after a deploy that adds or changes public pages. The key file
 * (public/<key>.txt) must already be live, so run it after the deploy.
 */
import { INDEXNOW_ENDPOINT, buildIndexNowPayload, sitemapUrls } from "../src/lib/indexNow";

const BASE_URL = "https://www.rcweb.dev";

async function main() {
  const args = process.argv.slice(2);
  let urls = args;
  if (urls.length === 0) {
    const res = await fetch(`${BASE_URL}/sitemap.xml`);
    if (!res.ok) throw new Error(`sitemap.xml: HTTP ${res.status}`);
    urls = sitemapUrls(await res.text());
  }
  const payload = buildIndexNowPayload(BASE_URL, urls);
  const res = await fetch(INDEXNOW_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
  });
  // 200 = accepted, 202 = accepted, key still being validated
  console.log(`IndexNow: HTTP ${res.status} for ${payload.urlList.length} URLs`);
  if (res.status !== 200 && res.status !== 202) {
    console.error(await res.text());
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
