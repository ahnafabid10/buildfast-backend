import { Request, Response } from "express";
import httpStatus from "http-status";
import { catchAsync } from "../../../shared/catchAsync";
import { sendResponse } from "../../../shared/sendResponse";
import { stripeService } from "./stripe.service";

const createCheckoutSession = catchAsync(async (req: Request, res: Response) => {
  const userId = req.user?.id as string;
  const result = await stripeService.createCheckoutSession(userId, req.body.plan);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Checkout session created successfully.",
    data: result,
  });
});

const changePlan = catchAsync(async (req: Request, res: Response) => {
  const userId = req.user?.id as string;
  const result = await stripeService.changePlan(userId, req.body.plan);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message:
      result.mode === "checkout"
        ? "Checkout session created successfully."
        : result.mode === "unchanged"
          ? "You are already on this plan."
          : "Subscription plan updated successfully.",
    data: result,
  });
});

const verifyCheckoutSession = catchAsync(async (req: Request, res: Response) => {
  const userId = req.user?.id as string;
  const result = await stripeService.verifyCheckoutSession(
    userId,
    req.body.sessionId
  );

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Subscription status verified successfully.",
    data: result,
  });
});

const handleWebhook = catchAsync(async (req: Request, res: Response) => {
  const payload = req.body as Buffer;
  const signature = req.headers["stripe-signature"];

  await stripeService.handleWebhook(
    payload,
    typeof signature === "string" ? signature : undefined
  );

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Webhook processed successfully.",
    data: null,
  });
});

const getSubscriptionStatus = catchAsync(async (req: Request, res: Response) => {
  const userId = req.user?.id as string;
  const result = await stripeService.getSubscriptionStatus(userId);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Subscription status retrieved successfully.",
    data: result,
  });
});

const getInvoices = catchAsync(async (req: Request, res: Response) => {
  const userId = req.user?.id as string;
  const result = await stripeService.getInvoices(userId);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Invoices retrieved successfully.",
    data: result,
  });
});

export const stripeController = {
  createCheckoutSession,
  changePlan,
  verifyCheckoutSession,
  handleWebhook,
  getSubscriptionStatus,
  getInvoices,
};
