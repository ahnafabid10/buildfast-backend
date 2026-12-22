import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { Resend } from "resend";
import config from "../config";

let resendClient: Resend | null = null;

const getResendClient = (): Resend => {
  if (!config.resend.api_key) {
    throw new Error("RESEND_API_KEY is not configured.");
  }
  if (!resendClient) {
    resendClient = new Resend(config.resend.api_key);
  }
  return resendClient;
};

export const generateOtp = (): string => {
  return randomInt(100000, 1000000).toString();
};

export const hashOtp = (otp: string): string => {
  return createHash("sha256").update(otp.trim()).digest("hex");
};

export const verifyOtpHash = (otp: string, storedHash: string | null): boolean => {
  if (!storedHash) return false;
  const candidateHash = hashOtp(otp);
  const candidateBuf = Buffer.from(candidateHash, "utf8");
  const storedBuf = Buffer.from(storedHash, "utf8");
  if (candidateBuf.length !== storedBuf.length) return false;
  return timingSafeEqual(candidateBuf, storedBuf);
};

export const sendVerificationOtpEmail = async (email: string, otp: string) => {
  const fromEmail = config.resend.sender_email || "no-reply@buildfast.com";
  const resend = getResendClient();

  try {
    const { data, error } = await resend.emails.send({
      from: `BuildFast <${fromEmail}>`,
      to: [email],
      subject: "BuildFast - Verify Your Email Address",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff;">
          <h2 style="color: #111827; text-align: center; margin-bottom: 16px;">Welcome to BuildFast!</h2>
          <p style="font-size: 15px; color: #374151; line-height: 1.6;">Thank you for creating a BuildFast account. Please enter the following 6-digit verification code to confirm your email address:</p>
          <div style="text-align: center; margin: 28px 0;">
            <span style="font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #2563eb; background-color: #eff6ff; padding: 12px 24px; border-radius: 8px; border: 1px dashed #2563eb; display: inline-block;">${otp}</span>
          </div>
          <p style="font-size: 14px; color: #6b7280; text-align: center;">This verification code is valid for <strong>8 hours</strong>.</p>
          <hr style="border: none; border-top: 1px solid #f3f4f6; margin: 20px 0;" />
          <p style="font-size: 12px; color: #9ca3af; text-align: center;">If you did not create a BuildFast account, you can safely ignore this email.</p>
        </div>
      `,
    });

    if (error) {
      console.error("Resend error sending verification email:", error.message);
      throw new Error(error.message);
    }
    return data;
  } catch (err) {
    console.error("Failed to send verification email.");
    throw err;
  }
};

export const sendForgotPasswordOtpEmail = async (email: string, otp: string) => {
  const fromEmail = config.resend.sender_email || "no-reply@buildfast.com";
  const resend = getResendClient();

  try {
    const { data, error } = await resend.emails.send({
      from: `BuildFast <${fromEmail}>`,
      to: [email],
      subject: "BuildFast - Password Reset Verification Code",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff;">
          <h2 style="color: #dc2626; text-align: center; margin-bottom: 16px;">Reset Your BuildFast Password</h2>
          <p style="font-size: 15px; color: #374151; line-height: 1.6;">We received a request to reset your BuildFast password. Use the 6-digit code below to complete your reset:</p>
          <div style="text-align: center; margin: 28px 0;">
            <span style="font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #dc2626; background-color: #fef2f2; padding: 12px 24px; border-radius: 8px; border: 1px dashed #dc2626; display: inline-block;">${otp}</span>
          </div>
          <p style="font-size: 14px; color: #6b7280; text-align: center;">This code will expire in <strong>8 hours</strong>.</p>
          <hr style="border: none; border-top: 1px solid #f3f4f6; margin: 20px 0;" />
          <p style="font-size: 12px; color: #9ca3af; text-align: center;">If you did not request a password reset for BuildFast, no action is required.</p>
        </div>
      `,
    });

    if (error) {
      console.error("Resend error sending password reset email:", error.message);
      throw new Error(error.message);
    }
    return data;
  } catch (err) {
    console.error("Failed to send password reset email.");
    throw err;
  }
};
