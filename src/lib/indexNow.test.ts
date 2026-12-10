import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { INDEXNOW_KEY, buildIndexNowPayload, sitemapUrls } from "./indexNow";

describe("buildIndexNowPayload", () => {
  it("keeps only the site's own URLs, without duplicates", () => {
    const payload = buildIndexNowPayload("https://www.rcweb.dev", [
      "https://www.rcweb.dev/case-study/al-barril",
      "https://www.rcweb.dev/case-study/al-barril",
      "https://rcweb.dev/blog",
      "https://example.com/",
      "not a url",
    ]);
    expect(payload).toEqual({
      host: "www.rcweb.dev",
      key: INDEXNOW_KEY,
      keyLocation: `https://www.rcweb.dev/${INDEXNOW_KEY}.txt`,
      urlList: ["https://www.rcweb.dev/case-study/al-barril"],
    });
  });

  it("refuses an empty list", () => {
    expect(() => buildIndexNowPayload("https://www.rcweb.dev", ["https://example.com/"])).toThrow();
  });
});

describe("sitemapUrls", () => {
  it("reads every <loc>", () => {
    const xml = "<urlset><url><loc>https://www.rcweb.dev/</loc></url><url><loc> https://www.rcweb.dev/es?a=1&amp;b=2 </loc></url></urlset>";
    expect(sitemapUrls(xml)).toEqual(["https://www.rcweb.dev/", "https://www.rcweb.dev/es?a=1&b=2"]);
  });
});

describe("key file", () => {
  it("public/<key>.txt holds the key", () => {
    const content = readFileSync(join(process.cwd(), "public", `${INDEXNOW_KEY}.txt`), "utf8");
    expect(content.trim()).toBe(INDEXNOW_KEY);
  });
});
