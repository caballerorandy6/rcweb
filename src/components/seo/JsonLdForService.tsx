import type { Locale } from "@/i18n/routing";
import type { Offer } from "@/lib/data";
import { serializeJsonLd } from "@/lib/seo/jsonLd";
import { serviceJsonLd } from "@/lib/seo/serviceJsonLd";

/** The Service entity of a catalogue offer, on the home page and on its own page */
export function JsonLdForService({ offer, locale }: { offer: Offer; locale: Locale }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(serviceJsonLd(offer, locale)) }}
    />
  );
}
