"use client";

import clsx from "clsx";
import { Suspense } from "react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { routing, type Locale } from "@/i18n/routing";
import { switchLanguagePath } from "@/i18n/switchLanguagePath";

type LanguageSwitchProps = {
  className?: string;
  /** Closes the drawer when used inside the mobile menu */
  onNavigate?: () => void;
};

/**
 * The EN | ES toggle. Links to the same page in the other language, with its
 * translated slug (`/about` ↔ `/es/sobre-mi`, also for each service) and its
 * query string; the URL alone carries the
 * choice, so there is no cookie and nobody is redirected automatically.
 */
export default function LanguageSwitch(props: LanguageSwitchProps) {
  // Pages are prerendered without a query string: the links get it once the
  // page hydrates (useSearchParams needs a Suspense boundary for that)
  return (
    <Suspense fallback={<Switch {...props} query={{}} />}>
      <SwitchWithQuery {...props} />
    </Suspense>
  );
}

function SwitchWithQuery(props: LanguageSwitchProps) {
  // Links in emails carry their token or session in the query: keep it
  return <Switch {...props} query={Object.fromEntries(useSearchParams())} />;
}

function Switch({
  className,
  onNavigate,
  query,
}: LanguageSwitchProps & { query: Record<string, string> }) {
  const t = useTranslations("Common.languageSwitch");
  const locale = useLocale();
  const pathname = usePathname();

  return (
    // A group, not a <nav>: it sits inside the header and again in the footer
    <div
      role="group"
      aria-label={t("label")}
      className={clsx(
        "inline-flex items-center rounded-full border border-gold/30 bg-gray-900/60 p-0.5 text-xs font-inter font-semibold uppercase tracking-wider",
        className
      )}
    >
      {routing.locales.map((target: Locale) => {
        if (target === locale) {
          return (
            <span
              key={target}
              lang={target}
              aria-current="true"
              className="rounded-full bg-gold px-2.5 py-1 text-black"
            >
              {target.toUpperCase()}
            </span>
          );
        }
        return (
          <Link
            key={target}
            href={{ pathname: switchLanguagePath(pathname, target), query }}
            lang={target}
            // Starts with the visible text, so "click ES" works in voice control
            aria-label={`${target.toUpperCase()}, ${t(target)}`}
            onClick={onNavigate}
            className="rounded-full px-2.5 py-1 text-white/70 transition-colors duration-200 hover:text-gold"
          >
            {target.toUpperCase()}
          </Link>
        );
      })}
    </div>
  );
}
