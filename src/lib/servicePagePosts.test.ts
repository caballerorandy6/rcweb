import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { servicePageShapes } from "@/lib/data";

// A related post that does not exist would vanish silently from the service page
describe("service pages: related blog posts", () => {
  const posts = path.join(process.cwd(), "content/blog");

  it.each(servicePageShapes.flatMap((shape) => shape.relatedPosts.map((slug) => [shape.offerId, slug])))(
    "%s links to an existing post: %s",
    (_offerId, slug) => {
      expect(existsSync(path.join(posts, `${slug}.md`))).toBe(true);
    }
  );

  it("the maintenance page links to the maintenance cost post", () => {
    const maintenance = servicePageShapes.find((shape) => shape.offerId === "maintenance");
    expect(maintenance?.relatedPosts).toContain("website-maintenance-cost-houston");
  });
});
