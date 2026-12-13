import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { optOutEmail } = vi.hoisted(() => ({ optOutEmail: vi.fn() }));
vi.mock("@/lib/emailOptOut", () => ({ optOutEmail }));
vi.mock("@/lib/projectUrl", () => ({ SITE_BASE_URL: "https://www.rcweb.dev" }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

import { NextRequest } from "next/server";
import { listUnsubscribeHeaders, unsubscribeToken } from "@/lib/unsubscribe";
import { GET, POST } from "./route";

beforeAll(() => {
  vi.stubEnv("AUTH_SECRET", "test-secret");
});
beforeEach(() => vi.clearAllMocks());

const email = "ana@example.com";

function oneClick(url: string) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "List-Unsubscribe=One-Click",
  });
}

describe("one-click unsubscribe", () => {
  it("puts a signed one-click link in the campaign headers", () => {
    const headers = listUnsubscribeHeaders("Ana@Example.com");
    expect(headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(headers["List-Unsubscribe"]).toBe(
      `<https://www.rcweb.dev/api/unsubscribe?email=ana%40example.com&token=${unsubscribeToken(email)}>`
    );
  });

  it("unsubscribes on the POST of the header link", async () => {
    const url = listUnsubscribeHeaders(email)["List-Unsubscribe"].slice(1, -1);
    const res = await POST(oneClick(url));
    expect(res.status).toBe(200);
    expect(optOutEmail).toHaveBeenCalledWith(email);
  });

  it("refuses a link whose token is not the address's", async () => {
    const res = await POST(
      oneClick(`https://www.rcweb.dev/api/unsubscribe?email=${email}&token=${unsubscribeToken("luis@example.com")}`)
    );
    expect(res.status).toBe(400);
    expect(optOutEmail).not.toHaveBeenCalled();
  });

  it("sends a GET (a link scanner, a browser) to the page instead of unsubscribing", async () => {
    const res = GET(new NextRequest(`https://www.rcweb.dev/api/unsubscribe?email=${email}&token=abc`));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`https://www.rcweb.dev/unsubscribe?email=${email}&token=abc`);
    expect(optOutEmail).not.toHaveBeenCalled();
  });
});
