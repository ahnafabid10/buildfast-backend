import { Role } from "@prisma/client";
import { Router } from "express";
import { auth } from "../../../middleware/auth";
import { validateRequest } from "../../../middleware/validateRequest";
import { stripeController } from "./stripe.controller";
import {
  changePlanSchema,
  checkoutSessionSchema,
  verifySessionSchema,
} from "./stripe.validation";

const router = Router();

router.post(
  "/checkout",
  auth(Role.USER, Role.ADMIN),
  validateRequest(checkoutSessionSchema),
  stripeController.createCheckoutSession
);

router.post(
  "/change-plan",
  auth(Role.USER, Role.ADMIN),
  validateRequest(changePlanSchema),
  stripeController.changePlan
);

router.post(
  "/verify-session",
  auth(Role.USER, Role.ADMIN),
  validateRequest(verifySessionSchema),
  stripeController.verifyCheckoutSession
);

router.get(
  "/status",
  auth(Role.USER, Role.ADMIN),
  stripeController.getSubscriptionStatus
);

router.get(
  "/invoices",
  auth(Role.USER, Role.ADMIN),
  stripeController.getInvoices
);

router.post("/webhook", stripeController.handleWebhook);

export const stripeRoutes = router;
