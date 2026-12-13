"use client";

/** What UTMTracker stores on the first page of a visit */
export interface UTMParams {
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
  referrer: string | null;
  landingPage: string | null;
}

export const UTM_STORAGE_KEY = "rcweb_utm_params";

/**
 * The visit's UTM parameters and referrer, as UTMTracker stored them, for the
 * forms that create a lead. Null outside the browser or when none were stored.
 */
export function getStoredUTMParams(): UTMParams | null {
  if (typeof window === "undefined") return null;

  const stored = sessionStorage.getItem(UTM_STORAGE_KEY);
  if (!stored) return null;

  try {
    return JSON.parse(stored);
  } catch {
    return null;
  }
}
