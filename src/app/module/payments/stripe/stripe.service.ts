import { SubscriptionPlan, SubscriptionStatus } from "@prisma/client";
import config from "../../../config";
import { HttpError } from "../../../errorHelpers/HttpError";
import { prisma } from "../../../lib/prisma";
import { getStripeClient } from "./stripe.client";
import {
  PaidSubscriptionPlan,
  assertPlanStripeConfigured,
  isSubscriptionCurrentlyActive,
} from "./stripe.config";
import {
  ISubscriptionStatusResponse,
  formatSubscriptionStatus,
  handleChangeSubscription,
  handleCheckoutCompleted,
  handleInvoiceEvent,
} from "./stripe.utils";

export interface IInvoiceItem {
  id: string;
  date: string;
  plan: string;
  amount: number;
  currency: string;
  status: "Paid" | "Pending" | "Failed";
  hostedInvoiceUrl: string | null;
}

export interface ICheckoutSessionResult {
  paymentUrl: string;
  sessionId: string;
}

export type TChangePlanResult =
  | {
      mode: "checkout";
      paymentUrl: string;
      sessionId: string;
    }
  | {
      mode: "changed" | "unchanged";
      subscription: ISubscriptionStatusResponse;
    };

const getPrimaryAppUrl = (): string => {
  const firstOrigin = (config.app_url || "http://localhost:3050")
    .split(",")
    .map((origin) => origin.trim())
    .find(Boolean);
  return (firstOrigin || "http://localhost:3050").replace(/\/+$/, "");
};

const getOrCreateStripeCustomerId = async (user: {
  id: string;
  email: string;
  name: string;
  existingCustomerId?: string | null;
}): Promise<string> => {
  if (user.existingCustomerId) {
    return user.existingCustomerId;
  }

  const stripe = getStripeClient();
  const customer = await stripe.customers.create({
    email: user.email,
    name: user.name,
    metadata: { userId: user.id },
  });

  // Save the Stripe customer ID atomically without activating a paid plan yet.
  await prisma.$transaction(async (tx) => {
    const existing = await tx.subscription.findUnique({
      where: { userId: user.id },
      select: { stripeCustomerId: true },
    });

    if (existing?.stripeCustomerId) {
      return;
    }

    await tx.subscription.upsert({
      where: { userId: user.id },
      create: {
        userId: user.id,
        plan: SubscriptionPlan.STARTER,
        status: SubscriptionStatus.ACTIVE,
        stripeCustomerId: customer.id,
      },
      update: {
        stripeCustomerId: customer.id,
      },
    });
  });

  return customer.id;
};

const createCheckoutSession = async (
  userId: string,
  plan: PaidSubscriptionPlan
): Promise<ICheckoutSessionResult> => {
  const priceId = assertPlanStripeConfigured(plan);

  const user = await prisma.$transaction(async (tx) => {
    const found = await tx.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        activeStatus: true,
        subscription: true,
      },
    });

    if (!found) {
      throw new HttpError(404, "User not found.");
    }

    if (found.activeStatus === "BLOCKED") {
      throw new HttpError(403, "Your account is blocked.", "ACCOUNT_BLOCKED");
    }

    if (
      found.subscription &&
      isSubscriptionCurrentlyActive(found.subscription) &&
      found.subscription.plan === plan
    ) {
      throw new HttpError(
        409,
        "You are already subscribed to this plan.",
        "ALREADY_SUBSCRIBED"
      );
    }

    return found;
  });

  const stripeCustomerId = await getOrCreateStripeCustomerId({
    id: user.id,
    email: user.email,
    name: user.name,
    existingCustomerId: user.subscription?.stripeCustomerId,
  });

  const stripe = getStripeClient();
  const appUrl = getPrimaryAppUrl();

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: stripeCustomerId,
    line_items: [
      {
        price: priceId,
        quantity: 1,
      },
    ],
    success_url: `${appUrl}/user/billing?payment=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${appUrl}/user/billing?payment=canceled`,
    metadata: {
      userId: user.id,
      plan,
    },
    subscription_data: {
      metadata: {
        userId: user.id,
        plan,
      },
    },
  });

  if (!session.url) {
    throw new HttpError(
      502,
      "Unable to start checkout session. Please try again.",
      "CHECKOUT_URL_MISSING"
    );
  }

  return {
    paymentUrl: session.url,
    sessionId: session.id,
  };
};

const changePlan = async (
  userId: string,
  targetPlan: SubscriptionPlan
): Promise<TChangePlanResult> => {
  const user = await prisma.$transaction(async (tx) => {
    const found = await tx.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        activeStatus: true,
        subscription: true,
      },
    });

    if (!found) {
      throw new HttpError(404, "User not found.");
    }

    if (found.activeStatus === "BLOCKED") {
      throw new HttpError(403, "Your account is blocked.", "ACCOUNT_BLOCKED");
    }

    return found;
  });

  const currentSubscription = user.subscription;
  const isActivePaid = isSubscriptionCurrentlyActive(currentSubscription);
  const currentEffectivePlan = isActivePaid && currentSubscription
    ? currentSubscription.plan
    : SubscriptionPlan.STARTER;

  if (currentEffectivePlan === targetPlan) {
    return {
      mode: "unchanged",
      subscription: formatSubscriptionStatus(currentSubscription),
    };
  }

  // Switching back to the free Starter plan cancels the active paid subscription.
  if (targetPlan === SubscriptionPlan.STARTER) {
    if (isActivePaid && currentSubscription?.stripeSubscriptionId) {
      const stripe = getStripeClient();
      const existingStripeSub = await stripe.subscriptions.retrieve(
        currentSubscription.stripeSubscriptionId
      );
      if (
        existingStripeSub.status !== "canceled" &&
        existingStripeSub.status !== "incomplete_expired"
      ) {
        await stripe.subscriptions.cancel(currentSubscription.stripeSubscriptionId);
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      return tx.subscription.upsert({
        where: { userId },
        create: {
          userId,
          plan: SubscriptionPlan.STARTER,
          status: SubscriptionStatus.CANCELED,
          currentPeriodEnd: null,
          stripePriceId: null,
        },
        update: {
          plan: SubscriptionPlan.STARTER,
          status: SubscriptionStatus.CANCELED,
          currentPeriodEnd: null,
          stripePriceId: null,
        },
      });
    });

    return {
      mode: "changed",
      subscription: formatSubscriptionStatus(updated),
    };
  }

  // Always open Stripe Checkout when switching to a paid plan.
  // The previous active subscription (if any) is canceled in handleCheckoutCompleted
  // only after the new checkout payment succeeds.
  const checkout = await createCheckoutSession(userId, targetPlan);
  return {
    mode: "checkout",
    ...checkout,
  };
};

const verifyCheckoutSession = async (
  userId: string,
  sessionId: string
): Promise<ISubscriptionStatusResponse> => {
  const stripe = getStripeClient();
  const session = await stripe.checkout.sessions.retrieve(sessionId);

  if (session.metadata?.userId !== userId) {
    throw new HttpError(
      403,
      "You do not have permission to verify this checkout session.",
      "FORBIDDEN"
    );
  }

  await handleCheckoutCompleted(session);

  const subscription = await prisma.subscription.findUnique({
    where: { userId },
  });

  return formatSubscriptionStatus(subscription);
};

const handleWebhook = async (
  payload: Buffer,
  signature: string | undefined
): Promise<void> => {
  const endpointSecret = config.stripe.webhook_secret.trim();
  if (!endpointSecret) {
    throw new HttpError(
      503,
      "Stripe webhook secret is not configured.",
      "PAYMENT_NOT_CONFIGURED"
    );
  }

  if (!signature) {
    throw new HttpError(
      400,
      "Missing Stripe webhook signature.",
      "INVALID_WEBHOOK_SIGNATURE"
    );
  }

  if (!Buffer.isBuffer(payload)) {
    throw new HttpError(400, "Invalid raw webhook payload.", "INVALID_PAYLOAD");
  }

  const stripe = getStripeClient();
  let event;
  try {
    event = stripe.webhooks.constructEvent(payload, signature, endpointSecret);
  } catch {
    throw new HttpError(
      400,
      "Invalid Stripe webhook signature.",
      "INVALID_WEBHOOK_SIGNATURE"
    );
  }

  switch (event.type) {
    case "checkout.session.completed":
      await handleCheckoutCompleted(event.data.object);
      break;
    case "invoice.paid":
      await handleInvoiceEvent(event.data.object, "PAID");
      break;
    case "invoice.payment_action_required":
      await handleInvoiceEvent(event.data.object, "PENDING");
      break;
    case "invoice.payment_failed":
      await handleInvoiceEvent(event.data.object, "FAILED");
      break;
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await handleChangeSubscription(event.data.object);
      break;
    default:
      break;
  }
};

const mapInvoiceStatus = (
  status: string | null | undefined
): IInvoiceItem["status"] => {
  if (status === "paid") return "Paid";
  if (status === "open" || status === "draft") return "Pending";
  return "Failed";
};

const getInvoices = async (userId: string): Promise<IInvoiceItem[]> => {
  const subscription = await prisma.subscription.findUnique({
    where: { userId },
    select: { stripeCustomerId: true },
  });

  if (!subscription?.stripeCustomerId) {
    return [];
  }

  let stripe;
  try {
    stripe = getStripeClient();
  } catch {
    return [];
  }

  const invoiceList = await stripe.invoices.list({
    customer: subscription.stripeCustomerId,
    limit: 25,
  });

  return invoiceList.data.map((invoice) => {
    const firstLine = invoice.lines?.data?.[0];
    const amountCents =
      invoice.status === "paid"
        ? (invoice.amount_paid ?? 0)
        : (invoice.amount_due ?? invoice.amount_paid ?? 0);

    return {
      id: invoice.number || invoice.id,
      date: new Date((invoice.created || 0) * 1000).toISOString(),
      plan: firstLine?.description || "Subscription",
      amount: amountCents / 100,
      currency: (invoice.currency || "usd").toUpperCase(),
      status: mapInvoiceStatus(invoice.status),
      hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
    };
  });
};

const getSubscriptionStatus = async (
  userId: string
): Promise<ISubscriptionStatusResponse> => {
  const subscription = await prisma.subscription.findUnique({
    where: { userId },
  });

  return formatSubscriptionStatus(subscription);
};

export const stripeService = {
  createCheckoutSession,
  changePlan,
  verifyCheckoutSession,
  handleWebhook,
  getSubscriptionStatus,
  getInvoices,
};
