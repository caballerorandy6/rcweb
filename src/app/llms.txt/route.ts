import { getPublicGoogleReviews } from "@/lib/googleReviews/queries";
import { buildLlmsTxt } from "@/lib/llms";

// Prerendered from the catalogue, blog, routes and the Google reviews of the
// home page. Regenerated when the reviews change (revalidatePagesWithReviews)
// or, as a safety net, every GOOGLE_REVIEWS_REFRESH_DAYS, like the home
export const dynamic = "force-static";
export const revalidate = 604800;

export async function GET() {
  const google = await getPublicGoogleReviews();
  return new Response(buildLlmsTxt(google?.reviews.length ? google.reviews : undefined), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
