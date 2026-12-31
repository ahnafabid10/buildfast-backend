import { SubscriptionPlan } from "@prisma/client";
import { z } from "zod";

export const checkoutSessionSchema = z
  .object({
    plan: z.enum([SubscriptionPlan.PRO, SubscriptionPlan.BUSINESS]),
  })
  .strict();

export const changePlanSchema = z
  .object({
    plan: z.enum([
      SubscriptionPlan.STARTER,
      SubscriptionPlan.PRO,
      SubscriptionPlan.BUSINESS,
    ]),
  })
  .strict();

export const verifySessionSchema = z
  .object({
    sessionId: z
      .string()
      .trim()
      .min(10, "Invalid checkout session ID.")
      .max(255, "Invalid checkout session ID.")
      .regex(/^cs_[a-zA-Z0-9_]+$/, "Invalid checkout session ID."),
  })
  .strict();
