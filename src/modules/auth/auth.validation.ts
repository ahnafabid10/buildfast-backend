import { z } from "zod";
import {
  emailSchema,
  otpSchema,
  passwordSchema,
  plainTextSchema,
} from "../../utils/zodHelpers";

export const loginSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema(1),
  })
  .strict();

export const googleLoginSchema = z
  .object({
    accessToken: plainTextSchema("Google token", 1, 4096),
  })
  .strict();

export const verifyEmailSchema = z
  .object({
    email: emailSchema,
    otp: otpSchema,
  })
  .strict();

export const resendOtpSchema = z
  .object({
    email: emailSchema,
  })
  .strict();

export const forgotPasswordSchema = z
  .object({
    email: emailSchema,
  })
  .strict();

export const resetPasswordSchema = z
  .object({
    email: emailSchema,
    otp: otpSchema,
    newPassword: passwordSchema(6),
  })
  .strict();
