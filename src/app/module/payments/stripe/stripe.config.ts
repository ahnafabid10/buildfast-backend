import { Subscription, SubscriptionPlan, SubscriptionStatus } from "@prisma/client";
import config from "../../../config";
import { HttpError } from "../../../errorHelpers/HttpError";
import { isStripeConfigured } from "./stripe.client";

export const PAID_PLANS = [
  SubscriptionPlan.PRO,
  SubscriptionPlan.BUSINESS,
] as const;

export type PaidSubscriptionPlan = (typeof PAID_PLANS)[number];

export interface IPlanDefinition {
  id: SubscriptionPlan;
  name: string;
  priceMonthly: number;
  interval: "month";
  description: string;
}

export const PLAN_CATALOG: Record<SubscriptionPlan, IPlanDefinition> = {
  [SubscriptionPlan.STARTER]: {
    id: SubscriptionPlan.STARTER,
    name: "Starter",
    priceMonthly: 0,
    interval: "month",
    description: "For individuals getting organized and testing ideas.",
  },
  [SubscriptionPlan.PRO]: {
    id: SubscriptionPlan.PRO,
    name: "Pro",
    priceMonthly: 29,
    interval: "month",
    description: "For growing teams that need more room and clarity.",
  },
  [SubscriptionPlan.BUSINESS]: {
    id: SubscriptionPlan.BUSINESS,
    name: "Business",
    priceMonthly: 79,
    interval: "month",
    description: "For larger organizations managing multiple teams.",
  },
};

export const isPaidPlan = (
  plan: SubscriptionPlan
): plan is PaidSubscriptionPlan =>
  plan === SubscriptionPlan.PRO || plan === SubscriptionPlan.BUSINESS;

export const getStripePriceId = (plan: PaidSubscriptionPlan): string => {
  if (plan === SubscriptionPlan.PRO) {
    return config.stripe.pro_price_id.trim();
  }
  return config.stripe.business_price_id.trim();
};

export const isPlanStripeConfigured = (plan: PaidSubscriptionPlan): boolean =>
  isStripeConfigured() && Boolean(getStripePriceId(plan));

export const assertPlanStripeConfigured = (
  plan: PaidSubscriptionPlan
): string => {
  if (!isStripeConfigured()) {
    throw new HttpError(
      503,
      "Stripe payments are not configured yet.",
      "PAYMENT_NOT_CONFIGURED"
    );
  }

  const priceId = getStripePriceId(plan);
  if (!priceId) {
    throw new HttpError(
      503,
      `Stripe price ID is not configured for the ${PLAN_CATALOG[plan].name} plan.`,
      "PAYMENT_NOT_CONFIGURED"
    );
  }

  return priceId;
};

export const getPlanFromPriceId = (
  priceId: string | null | undefined
): SubscriptionPlan | null => {
  if (!priceId) return null;

  const proPriceId = config.stripe.pro_price_id.trim();
  if (proPriceId && priceId === proPriceId) {
    return SubscriptionPlan.PRO;
  }

  const businessPriceId = config.stripe.business_price_id.trim();
  if (businessPriceId && priceId === businessPriceId) {
    return SubscriptionPlan.BUSINESS;
  }

  return null;
};

export const isSubscriptionCurrentlyActive = (
  subscription: Pick<Subscription, "plan" | "status" | "currentPeriodEnd"> | null
): boolean => {
  if (!subscription) return false;
  if (!isPaidPlan(subscription.plan)) return false;
  if (subscription.status !== SubscriptionStatus.ACTIVE) return false;
  if (!subscription.currentPeriodEnd) return false;
  return new Date(subscription.currentPeriodEnd).getTime() > Date.now();
};
