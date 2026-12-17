"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * On a page with the home hero (#home), the ContactBar starts hidden (CSS in
 * globals.css, so there is no flash before hydration) and slides in once the
 * hero has scrolled out of view. It hides again if the visitor scrolls back
 * up to the hero, where its own buttons already offer the call. Other pages
 * have no #home, so the bar is simply always there. Renders nothing.
 */
export default function ContactBarReveal() {
  const pathname = usePathname();

  useEffect(() => {
    const hero = document.getElementById("home");
    const bar = document.querySelector<HTMLElement>("[data-contact-bar]");
    if (!hero || !bar) return;

    const observer = new IntersectionObserver(([entry]) => {
      bar.toggleAttribute("data-revealed", !entry.isIntersecting);
    });
    observer.observe(hero);

    return () => {
      observer.disconnect();
      bar.removeAttribute("data-revealed");
    };
  }, [pathname]);

  return null;
}
