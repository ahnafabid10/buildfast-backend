import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { Resend } from "resend";
import config from "../config";

export interface IEmailPayload {
  to: string;
  subject: string;
  text: string;
  html: string;
}

type EmailTransport = (params: IEmailPayload) => Promise<unknown>;

let resendClient: Resend | null = null;
let testTransport: EmailTransport | null = null;

export const setEmailTransportForTests = (fn: EmailTransport | null): void => {
  testTransport = fn;
};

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
  return randomInt(100_000, 1_000_000).toString();
};

export const hashOtp = (otp: string, context = "email-otp"): string => {
  return createHmac("sha256", config.otp.hmac_secret)
    .update(`${context}:${otp.trim()}`)
    .digest("hex");
};

export const verifyOtpHash = (
  otp: string,
  storedHash: string | null | undefined,
  context = "email-otp"
): boolean => {
  const candidateHash = hashOtp(otp, context);
  const fallbackHash = "0".repeat(candidateHash.length);
  const target =
    storedHash && storedHash.length === candidateHash.length
      ? storedHash
      : fallbackHash;
  const matches = timingSafeEqual(
    Buffer.from(candidateHash, "utf8"),
    Buffer.from(target, "utf8")
  );
  return Boolean(
    storedHash && storedHash.length === candidateHash.length && matches
  );
};

export const sendEmail = async (payload: IEmailPayload) => {
  if (testTransport) {
    return testTransport(payload);
  }

  const fromEmail = config.resend.sender_email || "no-reply@buildfast.com";
  const resend = getResendClient();
  const { data, error } = await resend.emails.send({
    from: `BuildFast <${fromEmail}>`,
    to: [payload.to],
    subject: payload.subject,
    text: payload.text,
    html: payload.html,
  });

  if (error) {
    console.error("Resend error sending email.");
    throw new Error("Email delivery failed.");
  }
  return data;
};

export const sendVerificationOtpEmail = async (email: string, otp: string) => {
  const expiryMinutes = config.otp.codeExpiryMinutes;
  const subject = "BuildFast - Verify Your Email Address";
  const text = `Your BuildFast verification code is ${otp}. This code expires in ${expiryMinutes} minutes. If you did not request this code, you can safely ignore this email.`;
  const html = `
        <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff;">
          <h2 style="color: #111827; text-align: center; margin-bottom: 16px;">Welcome to BuildFast!</h2>
          <p style="font-size: 15px; color: #374151; line-height: 1.6;">Thank you for creating a BuildFast account. Please enter the following 6-digit verification code to confirm your email address:</p>
          <div style="text-align: center; margin: 28px 0;">
            <span style="font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #2563eb; background-color: #eff6ff; padding: 12px 24px; border-radius: 8px; border: 1px dashed #2563eb; display: inline-block;">${otp}</span>
          </div>
          <p style="font-size: 14px; color: #6b7280; text-align: center;">This verification code expires in <strong>${expiryMinutes} minutes</strong>.</p>
          <hr style="border: none; border-top: 1px solid #f3f4f6; margin: 20px 0;" />
          <p style="font-size: 12px; color: #9ca3af; text-align: center;">If you did not create a BuildFast account, you can safely ignore this email.</p>
        </div>
      `;

  try {
    return await sendEmail({ to: email, subject, text, html });
  } catch (err) {
    console.error("Failed to send verification email.");
    throw err;
  }
};

export const sendForgotPasswordOtpEmail = async (email: string, otp: string) => {
  const subject = "BuildFast - Password Reset Verification Code";
  const text = `Your BuildFast password reset code is ${otp}. This code will expire in 8 hours. If you did not request a password reset, no action is required.`;
  const html = `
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
      `;

  try {
    return await sendEmail({ to: email, subject, text, html });
  } catch (err) {
    console.error("Failed to send password reset email.");
    throw err;
  }
};
