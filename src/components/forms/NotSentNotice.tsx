"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import { notSentAnchor } from "@/lib/forms/notSent";

/**
 * Says that the browser sent the form before React could (lib/forms/notSent).
 * It is always in the HTML and CSS shows it when the address points at it, so
 * it works with JavaScript off. Goes inside the <form>: the next real
 * submission takes it away.
 */
export default function NotSentNotice({ form, children }: { form: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const element = ref.current?.closest("form");
    if (!element) return;
    const dismiss = () => {
      if (window.location.hash !== `#${notSentAnchor(form)}`) return;
      setDismissed(true);
      // Reloading the page must not bring the notice back
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    };
    element.addEventListener("submit", dismiss);
    return () => element.removeEventListener("submit", dismiss);
  }, [form]);

  if (dismissed) return null;

  return (
    <div
      ref={ref}
      id={notSentAnchor(form)}
      // Focused on arrival, so a screen reader starts reading here
      tabIndex={-1}
      className="relative col-span-full hidden scroll-mt-28 items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-left font-inter text-sm text-amber-100 focus:outline-hidden target:flex"
    >
      <ExclamationTriangleIcon className="h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
      <p>{children}</p>
    </div>
  );
}
