import { getTranslations } from "next-intl/server";
import { PhoneIcon } from "@heroicons/react/24/solid";
import Button from "@/components/ui/Button";
import WhatsAppIcon from "@/components/icons/WhatsApp";
import { COMPANY } from "@/lib/company";
import ContactBarReveal from "./ContactBarReveal";

/**
 * Call and WhatsApp, one tap away on phones and tablets: a bar fixed to the
 * bottom of every public page. Hidden from lg up, where the navbar shows the
 * number. Plain links rendered on the server; clicks are measured by
 * ContactClickTracker. On the home it waits until the hero has scrolled
 * away (ContactBarReveal), since the hero carries its own call buttons.
 */
export default async function ContactBar() {
  const t = await getTranslations("FloatingCta");

  return (
    <>
      {/* Keeps the end of the page (footer links) above the bar */}
      <div aria-hidden="true" className="h-[calc(4.5rem+env(safe-area-inset-bottom))] lg:hidden" />
      <nav
        data-contact-bar
        aria-label={t("contactBar")}
        className="fixed inset-x-0 bottom-0 z-40 lg:hidden border-t border-white/10 bg-gray-950 px-3 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgb(0_0_0/0.35)]"
      >
        <div className="mx-auto grid max-w-md grid-cols-2 gap-2.5">
          <Button href={COMPANY.phoneHref} size="sm" fullWidth className="h-12 text-base">
            <PhoneIcon className="h-5 w-5" aria-hidden="true" />
            {t("callNow")}
          </Button>
          <Button
            href={COMPANY.whatsappHref}
            variant="secondary"
            size="sm"
            fullWidth
            external
            className="h-12 text-base"
          >
            <WhatsAppIcon className="h-5 w-5" />
            {t("whatsapp")}
          </Button>
        </div>
      </nav>
      <ContactBarReveal />
    </>
  );
}
