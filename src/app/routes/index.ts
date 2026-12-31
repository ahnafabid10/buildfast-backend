import { Router } from "express";
import { OTP_CONFIG } from "../config/otp.config";
import { rateLimit } from "../middleware/security";
import { authRoutes } from "../module/auth/auth.route";
import { stripeRoutes } from "../module/payments/stripe/stripe.route";
import { userRoutes } from "../module/user/user.route";

const router = Router();

router.use(
  "/users/register",
  rateLimit("otp-send-ip", OTP_CONFIG.maxSendsPerIpPerHour, OTP_CONFIG.ipSendWindowMs),
  rateLimit("register", 5, 3_600_000)
);
router.use("/users", userRoutes);
router.use("/auth", authRoutes);
router.use("/payments/stripe", stripeRoutes);

export const IndexRoutes = router;
