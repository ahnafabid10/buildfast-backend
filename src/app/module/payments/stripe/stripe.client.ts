import Stripe from "stripe";
import config from "../../../config";
import { HttpError } from "../../../errorHelpers/HttpError";

let stripeClient: Stripe | null = null;

export const isStripeConfigured = (): boolean =>
  Boolean(config.stripe.secret_key.trim());

export const getStripeClient = (): Stripe => {
  const secretKey = config.stripe.secret_key.trim();
  if (!secretKey) {
    throw new HttpError(
      503,
      "Stripe payments are not configured yet.",
      "PAYMENT_NOT_CONFIGURED"
    );
  }

  if (!stripeClient) {
    stripeClient = new Stripe(secretKey);
  }

  return stripeClient;
};
