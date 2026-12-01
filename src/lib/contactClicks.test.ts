import { describe, expect, it } from "vitest";
import { classifyContactLink, contactClickEvent, isCalendlyBooking } from "./contactClicks";

describe("classifyContactLink", () => {
  it.each([
    ["tel:+13463757534", "phone"],
    ["TEL:3463757534", "phone"],
    ["https://wa.me/18325465983?text=Hi", "whatsapp"],
    ["https://api.whatsapp.com/send?phone=18325465983", "whatsapp"],
    ["mailto:contactus@rcweb.dev", "email"],
  ])("%s is a %s contact", (href, kind) => {
    expect(classifyContactLink(href)).toBe(kind);
  });

  it.each(["/schedule", "https://www.rcweb.dev/", "https://evil.com/wa.me/1", "#contact", ""])(
    "%s is not a contact link",
    (href) => {
      expect(classifyContactLink(href)).toBeNull();
    }
  );
});

describe("contactClickEvent", () => {
  it("names one GA4 event per channel, so each can be a key event", () => {
    expect(contactClickEvent("phone")).toBe("phone_click");
    expect(contactClickEvent("whatsapp")).toBe("whatsapp_click");
    expect(contactClickEvent("email")).toBe("email_click");
  });
});

describe("isCalendlyBooking", () => {
  it("accepts the booking message from Calendly", () => {
    expect(isCalendlyBooking("https://calendly.com", { event: "calendly.event_scheduled" })).toBe(true);
  });

  it.each([
    ["https://calendly.com", { event: "calendly.page_height" }],
    ["https://evil.com", { event: "calendly.event_scheduled" }],
    ["https://calendly.com", "calendly.event_scheduled"],
    ["https://calendly.com", null],
  ])("ignores %s %j", (origin, data) => {
    expect(isCalendlyBooking(origin, data)).toBe(false);
  });
});
