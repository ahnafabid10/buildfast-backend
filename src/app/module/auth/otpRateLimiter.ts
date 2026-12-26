import { createHmac } from "node:crypto";
import config from "../../config";
import { OTP_CONFIG } from "../../config/otp.config";
import { prisma } from "../../lib/prisma";
import { HttpError } from "../../errorHelpers/HttpError";

const buildBucketId = (key: string): string => {
  const secret = config.security.rate_limit_hash_secret || config.otp.hmac_secret;
  return createHmac("sha256", secret).update(key).digest("hex");
};

export const getEmailOtpBucketIds = (
  normalizedEmail: string,
  nowMs = Date.now()
) => {
  const hourPeriod = Math.floor(nowMs / OTP_CONFIG.emailHourWindowMs);
  const dayPeriod = Math.floor(nowMs / OTP_CONFIG.emailDayWindowMs);

  return {
    cooldownId: buildBucketId(`otp-email-cooldown:${normalizedEmail}`),
    hourId: buildBucketId(`otp-email-1h:${normalizedEmail}:${hourPeriod}`),
    dayId: buildBucketId(`otp-email-24h:${normalizedEmail}:${dayPeriod}`),
    hourWindowEndMs: (hourPeriod + 1) * OTP_CONFIG.emailHourWindowMs,
    dayWindowEndMs: (dayPeriod + 1) * OTP_CONFIG.emailDayWindowMs,
  };
};

export const enforceEmailOtpSendLimits = async (
  normalizedEmail: string,
  nowMs = Date.now()
): Promise<{ cooldownSeconds: number }> => {
  const { cooldownId, hourId, dayId, hourWindowEndMs, dayWindowEndMs } =
    getEmailOtpBucketIds(normalizedEmail, nowMs);

  const result = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${cooldownId}))`;

    const [cooldownBucket, hourBucket, dayBucket] = await Promise.all([
      tx.rateLimitBucket.findUnique({ where: { id: cooldownId } }),
      tx.rateLimitBucket.findUnique({ where: { id: hourId } }),
      tx.rateLimitBucket.findUnique({ where: { id: dayId } }),
    ]);

    if (cooldownBucket && cooldownBucket.expiresAt.getTime() > nowMs) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((cooldownBucket.expiresAt.getTime() - nowMs) / 1000)
      );
      return {
        allowed: false as const,
        retryAfterSeconds,
        message: `Please wait ${retryAfterSeconds} seconds before requesting another verification code.`,
      };
    }

    if (hourBucket && hourBucket.count >= OTP_CONFIG.maxSendsPerEmailPerHour) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((hourBucket.expiresAt.getTime() - nowMs) / 1000)
      );
      return {
        allowed: false as const,
        retryAfterSeconds,
        message:
          "Hourly verification email limit reached. Please try again later.",
      };
    }

    if (dayBucket && dayBucket.count >= OTP_CONFIG.maxSendsPerEmailPerDay) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((dayBucket.expiresAt.getTime() - nowMs) / 1000)
      );
      return {
        allowed: false as const,
        retryAfterSeconds,
        message:
          "Daily verification email limit reached. Please try again tomorrow.",
      };
    }

    const cooldownExpiresAt = new Date(nowMs + OTP_CONFIG.resendCooldownMs);
    const hourExpiresAt = new Date(hourWindowEndMs);
    const dayExpiresAt = new Date(dayWindowEndMs);

    await Promise.all([
      tx.rateLimitBucket.upsert({
        where: { id: cooldownId },
        create: { id: cooldownId, count: 1, expiresAt: cooldownExpiresAt },
        update: { count: 1, expiresAt: cooldownExpiresAt },
      }),
      tx.rateLimitBucket.upsert({
        where: { id: hourId },
        create: { id: hourId, count: 1, expiresAt: hourExpiresAt },
        update: { count: { increment: 1 } },
      }),
      tx.rateLimitBucket.upsert({
        where: { id: dayId },
        create: { id: dayId, count: 1, expiresAt: dayExpiresAt },
        update: { count: { increment: 1 } },
      }),
    ]);

    return { allowed: true as const };
  });

  if (!result.allowed) {
    throw new HttpError(429, result.message, "RATE_LIMITED", {
      retryAfterSeconds: result.retryAfterSeconds,
    });
  }

  return { cooldownSeconds: OTP_CONFIG.resendCooldownSeconds };
};
