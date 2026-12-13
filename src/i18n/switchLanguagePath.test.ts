import { describe, expect, it } from "vitest";
import { switchLanguagePath } from "./switchLanguagePath";

describe("switchLanguagePath", () => {
  it("translates the slug without ever adding the /en prefix", () => {
    expect(switchLanguagePath("/about", "es")).toBe("/es/sobre-mi");
    expect(switchLanguagePath("/es/sobre-mi", "en")).toBe("/about");
    expect(switchLanguagePath("/", "es")).toBe("/es");
    expect(switchLanguagePath("/es", "en")).toBe("/");
  });

  it("keeps the params and translates a service's slug", () => {
    expect(switchLanguagePath("/es/blog/a-post", "en")).toBe("/blog/a-post");
    expect(switchLanguagePath("/quote/tok%20en", "es")).toBe("/es/presupuesto/tok%20en");
    expect(switchLanguagePath("/services/web-design-houston", "es")).toBe("/es/servicios/diseno-web-houston");
    expect(switchLanguagePath("/es/servicios/diseno-web-houston", "en")).toBe("/services/web-design-houston");
  });

  it("understands the internal paths seen while prerendering", () => {
    expect(switchLanguagePath("/en", "es")).toBe("/es");
    expect(switchLanguagePath("/en/about", "es")).toBe("/es/sobre-mi");
    expect(switchLanguagePath("/es/services/diseno-web-houston", "en")).toBe("/services/web-design-houston");
  });

  it("goes home from an unknown page", () => {
    expect(switchLanguagePath("/es/nope", "en")).toBe("/");
    expect(switchLanguagePath("/a/b/c", "es")).toBe("/es");
    expect(switchLanguagePath("/blog/%E0%A4%A", "es")).toBe("/es");
  });
});
