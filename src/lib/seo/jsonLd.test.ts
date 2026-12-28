import { describe, expect, it } from "vitest";
import { serializeJsonLd } from "./jsonLd";

describe("serializeJsonLd", () => {
  it("leaves no < for the HTML parser and still parses back to the input", () => {
    const input = {
      "@type": "Review",
      author: { "@type": "Person", name: "</script><script>alert(1)</script>" },
      reviewBody: "Great work <!-- <script> </SCRIPT ><img src=x onerror=alert(1)>",
    };

    const output = serializeJsonLd(input);

    expect(output).not.toContain("<");
    expect(JSON.parse(output)).toEqual(input);
  });

  it("escapes a < in a key as well as in a value", () => {
    const input = { "</script>": ["a < b"] };

    const output = serializeJsonLd(input);

    expect(output).not.toContain("<");
    expect(JSON.parse(output)).toEqual(input);
  });

  it("writes ordinary data exactly as JSON.stringify does", () => {
    const input = { "@context": "https://schema.org", name: "Café & Bar > 5", rating: 4.9 };

    expect(serializeJsonLd(input)).toBe(JSON.stringify(input));
  });
});
