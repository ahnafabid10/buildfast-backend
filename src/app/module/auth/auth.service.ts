import { randomBytes } from "node:crypto";
import bcrypt from "bcrypt";
import { JwtPayload } from "jsonwebtoken";
import config from "../../config";
import { OTP_CONFIG } from "../../config/otp.config";
import { prisma } from "../../lib/prisma";
import {
  generateOtp,
  hashOtp,
  sendForgotPasswordOtpEmail,
  sendVerificationOtpEmail,
  verifyOtpHash,
} from "../../utils/email.service";
import { HttpError } from "../../errorHelpers/HttpError";
import { jwtUtils } from "../../utils/jwt";
import { RESERVED_USERNAMES } from "../../utils/zodHelpers";
import { IAuthResponse, IAuthUser, IGoogleLoginUser, ILoginUser } from "./auth.interface";
import { enforceEmailOtpSendLimits } from "./otpRateLimiter";

const EIGHT_HOURS_MS = 8 * 60 * 60 * 1000;

const toAuthUser = (user: {
  id: string;
  name: string;
  username: string;
  email: string;
  role: IAuthUser["role"];
  activeStatus: IAuthUser["activeStatus"];
  profilePhoto: string | null;
  bio: string | null;
  website: string | null;
  location: string | null;
  isVerified: boolean;
  createdAt: Date;
  updatedAt: Date;
}): IAuthUser => ({
  id: user.id,
  name: user.name,
  username: user.username,
  email: user.email,
  role: user.role,
  activeStatus: user.activeStatus,
  profilePhoto: user.profilePhoto,
  bio: user.bio,
  website: user.website,
  location: user.location,
  isVerified: user.isVerified,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

const issueTokens = (user: {
  id: string;
  name: string;
  email: string;
  role: string;
  sessionVersion: number;
}) => {
  const jwtPayload = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    sessionVersion: user.sessionVersion,
  };

  const accessToken = jwtUtils.createToken(
    jwtPayload,
    config.jwt.access_secret,
    config.jwt.access_expires_in
  );

  const refreshToken = jwtUtils.createToken(
    jwtPayload,
    config.jwt.refresh_secret,
    config.jwt.refresh_expires_in
  );

  return { accessToken, refreshToken };
};

const checkAndIncrementOtpRateLimit = (user: {
  otpSendCount: number;
  otpFirstSentAt: Date | null;
}) => {
  const now = new Date();
  let newCount = 1;
  let firstSentAt = now;

  if (user.otpFirstSentAt) {
    const elapsed = now.getTime() - new Date(user.otpFirstSentAt).getTime();
    if (elapsed < EIGHT_HOURS_MS) {
      if (user.otpSendCount >= 2) {
        const remainingMinutes = Math.ceil((EIGHT_HOURS_MS - elapsed) / (1000 * 60));
        const remainingHours = Math.ceil(remainingMinutes / 60);
        throw new HttpError(
          400,
          `OTP email limit reached. You can only receive up to 2 OTP emails per 8 hours. Please try again in ${remainingHours} hours.`
        );
      }
      newCount = user.otpSendCount + 1;
      firstSentAt = new Date(user.otpFirstSentAt);
    }
  }

  return { newCount, firstSentAt };
};

const loginUser = async (payload: ILoginUser): Promise<IAuthResponse> => {
  const normalizedEmail = payload.email.toLowerCase().trim();

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
  });

  if (!user) {
    throw new HttpError(401, "Invalid email or password.");
  }

  if (user.activeStatus === "BLOCKED") {
    throw new HttpError(403, "This account is blocked. Please contact support.");
  }

  const isPasswordValid = await bcrypt.compare(payload.password, user.password);
  if (!isPasswordValid) {
    throw new HttpError(401, "Invalid email or password.");
  }

  if (!user.isVerified) {
    throw new HttpError(
      403,
      "EMAIL_NOT_VERIFIED: Your email address is not verified yet. Please verify your email address to log in.",
      "EMAIL_NOT_VERIFIED"
    );
  }

  const { accessToken, refreshToken } = issueTokens(user);

  return {
    accessToken,
    refreshToken,
    user: toAuthUser(user),
  };
};

const buildUniqueGoogleUsername = async (normalizedEmail: string): Promise<string> => {
  const rawBase = normalizedEmail
    .split("@")[0]
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 25);

  const isInvalidBase =
    rawBase.length < 3 ||
    RESERVED_USERNAMES.includes(rawBase as (typeof RESERVED_USERNAMES)[number]);

  let candidate = isInvalidBase
    ? `user_${randomBytes(4).toString("hex")}`
    : rawBase;

  const existing = await prisma.user.findUnique({
    where: { username: candidate },
    select: { id: true },
  });

  if (existing) {
    candidate = `${candidate.slice(0, 38)}_${randomBytes(5).toString("hex")}`;
  }

  return candidate;
};

const googleLogin = async (payload: IGoogleLoginUser): Promise<IAuthResponse> => {
  if (!payload.accessToken || !config.google.client_id) {
    throw new HttpError(401, "Google authentication requires a valid token.");
  }

  // Step 1: Verify Google token audience and expiry via tokeninfo
  const tokenResponse = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(payload.accessToken)}`,
    { signal: AbortSignal.timeout(10_000) }
  );

  if (!tokenResponse.ok) {
    throw new HttpError(401, "Google token is invalid or expired.");
  }

  const tokenInfo = (await tokenResponse.json()) as {
    aud?: string;
    azp?: string;
    expires_in?: string | number;
  };

  const expiresIn = Number(tokenInfo.expires_in);
  if (
    tokenInfo.aud !== config.google.client_id ||
    !Number.isFinite(expiresIn) ||
    expiresIn <= 0
  ) {
    throw new HttpError(401, "Google token does not belong to this application.");
  }

  // Step 2: Fetch verified identity from userinfo
  const userInfoResponse = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${payload.accessToken}` },
    signal: AbortSignal.timeout(10_000),
  });

  if (!userInfoResponse.ok) {
    throw new HttpError(401, "Google identity could not be verified.");
  }

  const identity = (await userInfoResponse.json()) as {
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };

  if (!identity.email || identity.email_verified !== true) {
    throw new HttpError(401, "A verified Google email is required.");
  }

  const normalizedEmail = identity.email.toLowerCase().trim();

  let user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
  });

  if (!user) {
    const randomPassword = randomBytes(32).toString("hex");
    const hashedPassword = await bcrypt.hash(randomPassword, config.bcrypt_salt_rounds);
    const username = await buildUniqueGoogleUsername(normalizedEmail);

    user = await prisma.user.create({
      data: {
        name: (identity.name || "Google User").trim().slice(0, 255),
        username,
        email: normalizedEmail,
        password: hashedPassword,
        role: "USER",
        profilePhoto: identity.picture || null,
        isVerified: true,
      },
    });
  } else if (user.activeStatus === "BLOCKED") {
    throw new HttpError(403, "This account is blocked. Please contact support.");
  }

  const { accessToken, refreshToken } = issueTokens(user);

  return {
    accessToken,
    refreshToken,
    user: toAuthUser(user),
  };
};

const refreshToken = async (token?: string): Promise<{ accessToken: string }> => {
  if (!token) {
    throw new HttpError(401, "Please log in again.", "UNAUTHENTICATED");
  }

  const verification = jwtUtils.verifyToken(token, config.jwt.refresh_secret);
  if (
    !verification.success ||
    !verification.data ||
    typeof verification.data === "string" ||
    typeof verification.data.id !== "string"
  ) {
    throw new HttpError(401, "Please log in again.", "UNAUTHENTICATED");
  }

  const { id, sessionVersion } = verification.data as JwtPayload & {
    id: string;
    sessionVersion?: number;
  };

  const user = await prisma.user.findUnique({
    where: { id },
  });

  if (
    !user ||
    user.activeStatus === "BLOCKED" ||
    user.sessionVersion !== (sessionVersion ?? 0)
  ) {
    throw new HttpError(401, "Session expired. Please log in again.", "UNAUTHENTICATED");
  }

  const accessToken = jwtUtils.createToken(
    {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      sessionVersion: user.sessionVersion,
    },
    config.jwt.access_secret,
    config.jwt.access_expires_in
  );

  return { accessToken };
};

const verifyEmail = async (email: string, otp: string) => {
  const normalizedEmail = email.toLowerCase().trim();
  const context = `verify-email:${normalizedEmail}`;

  const result = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        isVerified: boolean;
        verificationOtp: string | null;
        verificationOtpExpires: Date | null;
        verificationOtpAttempts: number;
      }>
    >`SELECT id, "isVerified", "verificationOtp", "verificationOtpExpires", "verificationOtpAttempts" FROM "users" WHERE email = ${normalizedEmail} FOR UPDATE`;

    const row = rows[0];

    if (!row || row.isVerified || !row.verificationOtp) {
      verifyOtpHash(otp, null, context);
      return { outcome: "INVALID" as const };
    }

    if (
      !row.verificationOtpExpires ||
      Date.now() > new Date(row.verificationOtpExpires).getTime()
    ) {
      verifyOtpHash(otp, row.verificationOtp, context);
      await tx.user.update({
        where: { id: row.id },
        data: {
          verificationOtp: null,
          verificationOtpExpires: null,
          verificationOtpAttempts: 0,
        },
      });
      return { outcome: "EXPIRED" as const };
    }

    const isValid = verifyOtpHash(otp, row.verificationOtp, context);

    if (!isValid) {
      const nextAttempts = row.verificationOtpAttempts + 1;
      if (nextAttempts >= OTP_CONFIG.maxVerifyAttempts) {
        await tx.user.update({
          where: { id: row.id },
          data: {
            verificationOtp: null,
            verificationOtpExpires: null,
            verificationOtpAttempts: 0,
          },
        });
        return { outcome: "MAX_ATTEMPTS" as const, remainingAttempts: 0 };
      }

      await tx.user.update({
        where: { id: row.id },
        data: { verificationOtpAttempts: nextAttempts },
      });
      return {
        outcome: "WRONG" as const,
        remainingAttempts: OTP_CONFIG.maxVerifyAttempts - nextAttempts,
      };
    }

    await tx.user.update({
      where: { id: row.id },
      data: {
        isVerified: true,
        verificationOtp: null,
        verificationOtpExpires: null,
        verificationOtpAttempts: 0,
      },
    });

    return { outcome: "VERIFIED" as const };
  });

  if (result.outcome === "VERIFIED") {
    return { message: "Email address verified successfully!" };
  }

  if (result.outcome === "EXPIRED") {
    throw new HttpError(
      400,
      "This verification code has expired. Please request a new code.",
      "OTP_EXPIRED",
      { remainingAttempts: 0 }
    );
  }

  if (result.outcome === "MAX_ATTEMPTS") {
    throw new HttpError(
      400,
      "Too many incorrect attempts. This code has been invalidated — please request a new code.",
      "OTP_MAX_ATTEMPTS",
      { remainingAttempts: 0 }
    );
  }

  if (result.outcome === "WRONG") {
    throw new HttpError(
      400,
      `Incorrect verification code. ${result.remainingAttempts} ${result.remainingAttempts === 1 ? "attempt" : "attempts"} remaining.`,
      "OTP_WRONG",
      { remainingAttempts: result.remainingAttempts }
    );
  }

  throw new HttpError(
    400,
    "Invalid or expired verification code. Please check the code or request a new one.",
    "OTP_INVALID"
  );
};

const resendVerificationOtp = async (email: string) => {
  const genericMessage =
    "If an unverified account exists for this email, a 6-digit verification code has been sent.";
  const normalizedEmail = email.toLowerCase().trim();

  const { cooldownSeconds } = await enforceEmailOtpSendLimits(normalizedEmail);

  const otp = generateOtp();
  const otpHash = hashOtp(otp, `verify-email:${normalizedEmail}`);
  const now = new Date();
  const otpExpiresAt = new Date(now.getTime() + OTP_CONFIG.codeExpiryMs);

  const shouldSend = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{ id: string; isVerified: boolean }>
    >`SELECT id, "isVerified" FROM "users" WHERE email = ${normalizedEmail} FOR UPDATE`;

    const row = rows[0];
    if (!row || row.isVerified) {
      return false;
    }

    await tx.user.update({
      where: { id: row.id },
      data: {
        verificationOtp: otpHash,
        verificationOtpExpires: otpExpiresAt,
        verificationOtpAttempts: 0,
        verificationOtpSentAt: now,
      },
    });

    return true;
  });

  if (shouldSend) {
    try {
      await sendVerificationOtpEmail(normalizedEmail, otp);
    } catch {
      console.error("Verification email delivery failed; resend remains available.");
    }
  }

  return { message: genericMessage, cooldownSeconds };
};

const forgotPassword = async (email: string) => {
  const genericMessage =
    "If an account with this email exists, a password reset OTP has been sent.";
  const normalizedEmail = email.toLowerCase().trim();
  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
  });

  if (!user) {
    return { message: genericMessage };
  }

  const { newCount, firstSentAt } = checkAndIncrementOtpRateLimit(user);

  const otp = generateOtp();
  const otpExpiresAt = new Date(Date.now() + EIGHT_HOURS_MS);

  await prisma.user.update({
    where: { id: user.id },
    data: {
      resetPasswordOtp: hashOtp(otp, `reset-password:${normalizedEmail}`),
      resetPasswordOtpExpires: otpExpiresAt,
      otpSendCount: newCount,
      otpFirstSentAt: firstSentAt,
    },
  });

  await sendForgotPasswordOtpEmail(user.email, otp);

  return { message: genericMessage };
};

const resetPassword = async (email: string, otp: string, newPassword: string) => {
  const normalizedEmail = email.toLowerCase().trim();
  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
  });

  if (!user) {
    throw new HttpError(400, "User with this email was not found.");
  }

  if (!verifyOtpHash(otp, user.resetPasswordOtp, `reset-password:${normalizedEmail}`)) {
    throw new HttpError(400, "Invalid password reset OTP code.");
  }

  if (!user.resetPasswordOtpExpires || new Date() > user.resetPasswordOtpExpires) {
    throw new HttpError(
      400,
      "Password reset OTP code has expired. Please request a new code."
    );
  }

  const hashedPassword = await bcrypt.hash(newPassword, config.bcrypt_salt_rounds);

  await prisma.user.update({
    where: { id: user.id },
    data: {
      password: hashedPassword,
      sessionVersion: { increment: 1 },
      resetPasswordOtp: null,
      resetPasswordOtpExpires: null,
    },
  });

  return { message: "Password has been reset successfully." };
};

export const authService = {
  loginUser,
  googleLogin,
  refreshToken,
  verifyEmail,
  resendVerificationOtp,
  forgotPassword,
  resetPassword,
};
