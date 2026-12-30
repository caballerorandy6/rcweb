import { revalidatePath } from "next/cache";

/**
 * What shows the Google reviews (the home, its LocalBusiness JSON-LD and
 * /llms.txt) is prerendered: regenerate it, in both languages, whenever the
 * stored reviews change. They also expire on their own after
 * GOOGLE_REVIEWS_REFRESH_DAYS as a safety net (`revalidate` in each route).
 */
export function revalidatePagesWithReviews(): void {
  revalidatePath("/[locale]", "page");
  revalidatePath("/llms.txt");
}
