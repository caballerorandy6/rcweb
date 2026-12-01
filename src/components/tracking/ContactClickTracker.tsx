"use client";

import { useEffect } from "react";
import { trackContactClick, trackScheduleBooked } from "@/lib/analytics";
import { classifyContactLink, contactClickEvent, isCalendlyBooking } from "@/lib/contactClicks";
import { trackPhoneConversion } from "@/lib/phoneConversion";
import { trackFBContact } from "@/components/tracking/FacebookPixel";
import { trackLinkedInConversion } from "@/lib/linkedin";

/**
 * Measures every way a visitor reaches out, from one place: a click on any
 * tel:, WhatsApp or mailto: link (one delegated listener, so new buttons are
 * covered without wiring each one) and a meeting booked in Calendly.
 * Renders nothing.
 */
export default function ContactClickTracker() {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!link) return;
      const kind = classifyContactLink(link.getAttribute("href") ?? "");
      if (!kind) return;
      trackContactClick(contactClickEvent(kind), link.textContent?.trim().slice(0, 100));
      // Ads, Meta and LinkedIn still get the call conversion they had
      if (kind === "phone") trackPhoneConversion();
      if (kind === "whatsapp") {
        trackFBContact();
        trackLinkedInConversion();
      }
    };
    const onMessage = (event: MessageEvent) => {
      if (isCalendlyBooking(event.origin, event.data)) trackScheduleBooked();
    };

    document.addEventListener("click", onClick, { capture: true });
    window.addEventListener("message", onMessage);
    return () => {
      document.removeEventListener("click", onClick, { capture: true });
      window.removeEventListener("message", onMessage);
    };
  }, []);

  return null;
}
