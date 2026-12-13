"use client";

import { useEffect } from "react";
import { UTM_STORAGE_KEY, type UTMParams } from "@/hooks/useUTMParams";

/** A referrer from this same site says nothing about where the visitor came from */
function externalReferrer(): string | null {
  if (!document.referrer) return null;
  try {
    return new URL(document.referrer).host === window.location.host ? null : document.referrer;
  } catch {
    return null;
  }
}

/**
 * Keeps the UTM parameters and referrer of the first page of a visit in
 * sessionStorage, so the contact form can attach them to the lead. Lives in
 * the root layout to catch any landing page.
 */
export default function UTMTracker() {
  useEffect(() => {
    // First touch of the visit wins
    if (sessionStorage.getItem(UTM_STORAGE_KEY)) return;

    const urlParams = new URLSearchParams(window.location.search);
    const utmParams: UTMParams = {
      utmSource: urlParams.get("utm_source"),
      utmMedium: urlParams.get("utm_medium"),
      utmCampaign: urlParams.get("utm_campaign"),
      utmTerm: urlParams.get("utm_term"),
      utmContent: urlParams.get("utm_content"),
      referrer: externalReferrer(),
      landingPage: window.location.pathname,
    };

    // Only store if we have at least one UTM param or an outside referrer
    const hasData =
      utmParams.utmSource || utmParams.utmMedium || utmParams.utmCampaign || utmParams.referrer;

    if (hasData) {
      sessionStorage.setItem(UTM_STORAGE_KEY, JSON.stringify(utmParams));
    }
  }, []);

  return null;
}
