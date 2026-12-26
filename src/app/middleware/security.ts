import { createHmac } from "node:crypto";
import { Request, RequestHandler } from "express";
import config from "../config";
import { prisma } from "../lib/prisma";
import { HttpError } from "../errorHelpers/HttpError";
import { catchAsync } from "../shared/catchAsync";

export const allowedOrigins = (): string[] =>
  (config.app_url || "http://localhost:3000")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

export const getClientIp = (req: Request): string => {
  const trustProxyEnabled = Boolean(req.app?.get("trust proxy"));
  if (trustProxyEnabled) {
    return req.ip || req.socket?.remoteAddress || "unknown";
  }
  return req.socket?.remoteAddress || "unknown";
};

export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cache-Control": "no-store",
  });

  if (config.env === "production") {
    res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  next();
};

// State-changing browser requests must originate from an allowed Origin and carry
// the preflighted X-Requested-With header.
export const csrfProtection: RequestHandler = (req, _res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    next();
    return;
  }

  const origin = req.get("origin");
  if (origin && !allowedOrigins().includes(origin)) {
    next(new HttpError(403, "This request origin is not allowed.", "CSRF_FAILED"));
    return;
  }

  if (
    (origin || req.cookies?.accessToken || req.cookies?.refreshToken) &&
    req.get("X-Requested-With") !== "XMLHttpRequest"
  ) {
    next(new HttpError(403, "Request verification failed.", "CSRF_FAILED"));
    return;
  }

  next();
};

// PostgreSQL-backed rate limit buckets ensure consistent limits across serverless/multi-instance deployments.
export const rateLimit = (
  scope: string,
  max: number,
  windowMs = 60_000
): RequestHandler =>
  catchAsync(async (req, res, next) => {
    const now = Date.now();
    const period = Math.floor(now / windowMs);
    const windowEndMs = (period + 1) * windowMs;
    const clientIp = getClientIp(req);
    const identity = `${scope}:${clientIp}:${period}`;
    const secret = config.security.rate_limit_hash_secret || config.jwt.access_secret;
    const id = createHmac("sha256", secret).update(identity).digest("hex");

    const bucket = await prisma.rateLimitBucket.upsert({
      where: { id },
      create: { id, count: 1, expiresAt: new Date(windowEndMs) },
      update: { count: { increment: 1 } },
    });

    if (bucket.count > max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((windowEndMs - now) / 1000));
      res.set("Retry-After", String(retryAfterSeconds));
      throw new HttpError(
        429,
        `Too many requests. Please try again in ${retryAfterSeconds} seconds.`,
        "RATE_LIMITED",
        { retryAfterSeconds }
      );
    }

    next();
  });
