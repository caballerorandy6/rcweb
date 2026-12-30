import Stripe from "stripe";

/**
 * Centralized Stripe instance
 * Ensures consistent API version and configuration across the application
 */

if (!process.env.STRIPE_SECRET_KEY) {
  throw new Error("STRIPE_SECRET_KEY environment variable is not set");
}

// The API version charges, taxes and webhooks were tested with. It stays put
// when the SDK is updated: moving it is its own change, after reading Stripe's
// changelog and testing in the sandbox. The SDK types only name its newest
// version, hence the cast; within a major (endive) versions only add fields.
const STRIPE_API_VERSION = "2026-09-30.endive";

// Create singleton Stripe instance.
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
  apiVersion: STRIPE_API_VERSION as Stripe.LatestApiVersion,
  typescript: true,
});

export default stripe;

// Export type for use in other files
export type { Stripe };
