import { describe, expect, it } from "vitest";
import { notSentAnchor, notSentFormProps, notSentLocation } from "./notSent";

const HOST = "rcweb.dev";

describe("notSentFormProps", () => {
  it("posts, so the browser never writes the fields in the address", () => {
    expect(notSentFormProps("contact")).toEqual({
      method: "post",
      action: "/api/form-not-sent?form=contact",
    });
  });
});

describe("notSentLocation", () => {
  const back = (form: string | null, referer: string | null) => notSentLocation({ form, referer, host: HOST });

  it("goes back to the page of the form, at its notice", () => {
    expect(back("contact", "https://rcweb.dev/es/agendar?service=website-redesign")).toBe(
      `/es/agendar?service=website-redesign#${notSentAnchor("contact")}`
    );
  });

  it("always sends the sign-in to the clean login page", () => {
    const login = `/admin/login#${notSentAnchor("login")}`;
    expect(back("login", "https://rcweb.dev/admin/login?email=a%40b.test&password=x")).toBe(login);
    expect(back("login", null)).toBe(login);
  });

  it("falls back to the home page without a usable referrer", () => {
    for (const referer of [null, "", "not a url", "https://evil.test/phishing"]) {
      expect(back("contact", referer)).toBe(`/#${notSentAnchor("contact")}`);
    }
  });

  it("never leaves the site", () => {
    for (const referer of ["https://rcweb.dev//evil.test/x", "https://rcweb.dev/\\\\evil.test/x"]) {
      expect(back("contact", referer)).toBe(`/evil.test/x#${notSentAnchor("contact")}`);
    }
  });

  it("ignores a form name it could not have written", () => {
    for (const form of [null, "", "a b", "x\r\nSet-Cookie: a=b", "a".repeat(65)]) {
      expect(back(form, "https://rcweb.dev/blog")).toBe("/blog");
    }
  });
});
