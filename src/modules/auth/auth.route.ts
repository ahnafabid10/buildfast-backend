import { Router } from "express";
import { OTP_CONFIG } from "../../config/otp.config";
import { rateLimit } from "../../middlewares/security";
import { validateRequest } from "../../middlewares/validateRequest";
import { authController } from "./auth.controller";
import {
  forgotPasswordSchema,
  googleLoginSchema,
  loginSchema,
  resendOtpSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from "./auth.validation";

const ONE_MINUTE_MS = 60_000;
const ONE_HOUR_MS = 3_600_000;

const router = Router();

router.post(
  "/login",
  rateLimit("login", 10, ONE_MINUTE_MS),
  validateRequest(loginSchema),
  authController.loginUser
);

router.post(
  "/google",
  rateLimit("google", 10, ONE_MINUTE_MS),
  validateRequest(googleLoginSchema),
  authController.googleLogin
);

router.post(
  "/refresh-token",
  rateLimit("refresh", 30, ONE_MINUTE_MS),
  authController.refreshToken
);

router.post("/logout", authController.logout);

router.post(
  "/verify-email",
  rateLimit("otp-verify-ip", OTP_CONFIG.maxVerifyPerIpPer10Min, OTP_CONFIG.ipVerifyWindowMs),
  validateRequest(verifyEmailSchema),
  authController.verifyEmail
);

router.post(
  "/resend-verification-otp",
  rateLimit("otp-send-ip", OTP_CONFIG.maxSendsPerIpPerHour, OTP_CONFIG.ipSendWindowMs),
  validateRequest(resendOtpSchema),
  authController.resendVerificationOtp
);

router.post(
  "/forgot-password",
  rateLimit("forgot", 4, ONE_HOUR_MS),
  validateRequest(forgotPasswordSchema),
  authController.forgotPassword
);

router.post(
  "/reset-password",
  rateLimit("reset", 10, ONE_MINUTE_MS),
  validateRequest(resetPasswordSchema),
  authController.resetPassword
);

export const authRoutes = router;
