import { Subscription, SubscriptionPlan, SubscriptionStatus } from "@prisma/client";
import Stripe from "stripe";
import { prisma } from "../../../lib/prisma";
import { getStripeClient, isStripeConfigured } from "./stripe.client";
import {
  PLAN_CATALOG,
  getPlanFromPriceId,
  isPaidPlan,
  isPlanStripeConfigured,
  isSubscriptionCurrentlyActive,
} from "./stripe.config";

export interface ISubscriptionStatusResponse {
  plan: SubscriptionPlan;
  storedPlan: SubscriptionPlan;
  status: SubscriptionStatus;
  isSubscribed: boolean;
  currentPeriodEnd: string | null;
  stripeConfigured: boolean;
  configuredPlans: {
    PRO: boolean;
    BUSINESS: boolean;
  };
  planDetails: (typeof PLAN_CATALOG)[SubscriptionPlan];
}

export const getPeriodEnd = (payload: Stripe.Subscription): Date | null => {
  const itemPeriodEnd = payload.items.data[0]?.current_period_end;
  if (typeof itemPeriodEnd === "number" && Number.isFinite(itemPeriodEnd) && itemPeriodEnd > 0) {
    return new Date(itemPeriodEnd * 1000);
  }

  const fallback = payload.cancel_at ?? payload.ended_at;
  if (typeof fallback === "number" && Number.isFinite(fallback) && fallback > 0) {
    return new Date(fallback * 1000);
  }

  return null;
};

export const mapStripeSubscriptionStatus = (
  status: Stripe.Subscription.Status
): SubscriptionStatus => {
  if (status === "active" || status === "trialing") {
    return SubscriptionStatus.ACTIVE;
  }
  if (status === "canceled") {
    return SubscriptionStatus.CANCELED;
  }
  return SubscriptionStatus.EXPIRED;
};

export const parsePlanMetadata = (value: unknown): SubscriptionPlan | null => {
  if (
    value === SubscriptionPlan.STARTER ||
    value === SubscriptionPlan.PRO ||
    value === SubscriptionPlan.BUSINESS
  ) {
    return value;
  }
  return null;
};

const extractStripeId = (
  value: string | { id: string } | null | undefined
): string | null => {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (typeof value === "object" && typeof value.id === "string") {
    return value.id;
  }
  return null;
};

export const formatSubscriptionStatus = (
  subscription: Subscription | null
): ISubscriptionStatusResponse => {
  const isActive = isSubscriptionCurrentlyActive(subscription);
  const storedPlan = subscription?.plan ?? SubscriptionPlan.STARTER;
  const effectivePlan = isActive ? storedPlan : SubscriptionPlan.STARTER;
  const effectiveStatus = subscription
    ? !isActive &&
      isPaidPlan(storedPlan) &&
      subscription.status === SubscriptionStatus.ACTIVE
      ? SubscriptionStatus.EXPIRED
      : subscription.status
    : SubscriptionStatus.ACTIVE;

  return {
    plan: effectivePlan,
    storedPlan,
    status: effectiveStatus,
    isSubscribed: isActive,
    currentPeriodEnd:
      isActive && subscription?.currentPeriodEnd
        ? new Date(subscription.currentPeriodEnd).toISOString()
        : null,
    stripeConfigured: isStripeConfigured(),
    configuredPlans: {
      PRO: isPlanStripeConfigured(SubscriptionPlan.PRO),
      BUSINESS: isPlanStripeConfigured(SubscriptionPlan.BUSINESS),
    },
    planDetails: PLAN_CATALOG[effectivePlan],
  };
};

export const handleCheckoutCompleted = async (
  session: Stripe.Checkout.Session
): Promise<Subscription | null> => {
  if (session.mode !== "subscription") {
    return null;
  }

  if (
    session.payment_status !== "paid" &&
    session.payment_status !== "no_payment_required"
  ) {
    return null;
  }

  const userId = session.metadata?.userId;
  const stripeCustomerId = extractStripeId(session.customer);
  const stripeSubscriptionId = extractStripeId(session.subscription);

  if (!userId || !stripeSubscriptionId || !stripeCustomerId) {
    console.warn("Stripe webhook: missing values for checkout.session.completed");
    return null;
  }

  const stripe = getStripeClient();
  const stripeSubscription = await stripe.subscriptions.retrieve(stripeSubscriptionId);
  const priceId = stripeSubscription.items.data[0]?.price?.id ?? null;
  const resolvedPlan =
    getPlanFromPriceId(priceId) ??
    parsePlanMetadata(stripeSubscription.metadata?.plan) ??
    parsePlanMetadata(session.metadata?.plan) ??
    SubscriptionPlan.PRO;
  const status = mapStripeSubscriptionStatus(stripeSubscription.status);
  const currentPeriodEnd = getPeriodEnd(stripeSubscription);

  const { subscription, previousSubscriptionId } = await prisma.$transaction(
    async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true },
      });

      if (!user) {
        console.warn(`Stripe webhook: user not found for checkout session (${userId})`);
        return { subscription: null, previousSubscriptionId: null };
      }

      const existingForUser = await tx.subscription.findUnique({
        where: { userId },
        select: { stripeSubscriptionId: true },
      });
      const oldSubId =
        existingForUser?.stripeSubscriptionId &&
        existingForUser.stripeSubscriptionId !== stripeSubscriptionId
          ? existingForUser.stripeSubscriptionId
          : null;

      const existingBySub = await tx.subscription.findUnique({
        where: { stripeSubscriptionId },
        select: { userId: true },
      });
      if (existingBySub && existingBySub.userId !== userId) {
        console.warn("Stripe webhook: subscription ID already belongs to another user");
        return { subscription: null, previousSubscriptionId: null };
      }

      const existingByCustomer = await tx.subscription.findUnique({
        where: { stripeCustomerId },
        select: { userId: true },
      });
      if (existingByCustomer && existingByCustomer.userId !== userId) {
        console.warn("Stripe webhook: customer ID already belongs to another user");
        return { subscription: null, previousSubscriptionId: null };
      }

      const upserted = await tx.subscription.upsert({
        where: { userId },
        create: {
          userId,
          plan: resolvedPlan,
          status,
          currentPeriodEnd,
          stripeCustomerId,
          stripeSubscriptionId,
          stripePriceId: priceId,
        },
        update: {
          plan: resolvedPlan,
          status,
          currentPeriodEnd,
          stripeCustomerId,
          stripeSubscriptionId,
          stripePriceId: priceId,
        },
      });

      return { subscription: upserted, previousSubscriptionId: oldSubId };
    }
  );

  // Cancel the replaced Stripe subscription after DB commit to avoid double billing.
  if (previousSubscriptionId) {
    try {
      const previousSub = await stripe.subscriptions.retrieve(previousSubscriptionId);
      if (
        previousSub.status !== "canceled" &&
        previousSub.status !== "incomplete_expired"
      ) {
        await stripe.subscriptions.cancel(previousSubscriptionId);
      }
    } catch {
      console.warn(
        `Stripe checkout: failed to cancel previous subscription (${previousSubscriptionId})`
      );
    }
  }

  return subscription;
};

export const handleChangeSubscription = async (
  payload: Stripe.Subscription
): Promise<Subscription | null> => {
  const stripeSubscriptionId = payload.id;
  const status = mapStripeSubscriptionStatus(payload.status);
  const priceId = payload.items.data[0]?.price?.id ?? null;
  const resolvedPlan =
    getPlanFromPriceId(priceId) ?? parsePlanMetadata(payload.metadata?.plan);
  const currentPeriodEnd = getPeriodEnd(payload);

  return prisma.$transaction(async (tx) => {
    const existing = await tx.subscription.findUnique({
      where: { stripeSubscriptionId },
    });

    if (!existing) {
      console.warn(
        `Stripe webhook: no subscription found for ID ${stripeSubscriptionId}`
      );
      return null;
    }

    return tx.subscription.update({
      where: { stripeSubscriptionId },
      data: {
        status,
        currentPeriodEnd,
        ...(priceId ? { stripePriceId: priceId } : {}),
        ...(resolvedPlan ? { plan: resolvedPlan } : {}),
      },
    });
  });
};
