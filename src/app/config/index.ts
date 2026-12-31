import dotenv from "dotenv";
import path from "path";
import { z } from "zod";
import { OTP_CONFIG } from "./otp.config";

dotenv.config({ path: path.join(process.cwd(), ".env") });

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(5050),
    DATABASE_URL: z.string().optional(),
    APP_URL: z.string().default("http://localhost:3050"),

    BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(4).max(15).default(10),
    JWT_ACCESS_SECRET: z.string().optional(),
    JWT_REFRESH_SECRET: z.string().optional(),
    JWT_ACCESS_EXPIRES_IN: z.string().default("1d"),
    JWT_REFRESH_EXPIRES_IN: z.string().default("30d"),

    GOOGLE_CLIENT_ID: z.string().default(""),
    GOOGLE_CLIENT_SECRET: z.string().default(""),

    RESEND_API_KEY: z.string().default(""),
    SENDER_EMAIL: z.string().default("no-reply@buildfast.com"),

    STRIPE_SECRET_KEY: z.string().default(""),
    STRIPE_WEBHOOK_SECRET: z.string().default(""),
    STRIPE_PRO_PRICE_ID: z.string().default(""),
    STRIPE_BUSINESS_PRICE_ID: z.string().default(""),

    RATE_LIMIT_HASH_SECRET: z.string().optional(),
    OTP_HMAC_SECRET: z.string().optional(),
    COOKIE_SAME_SITE: z.enum(["lax", "none", "strict"]).default("lax"),
    TRUST_PROXY: z.string().optional(),
    VERCEL: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production") {
      const requiredKeys = [
        "DATABASE_URL",
        "APP_URL",
        "JWT_ACCESS_SECRET",
        "JWT_REFRESH_SECRET",
      ] as const;

      for (const key of requiredKeys) {
        if (!env[key] || env[key]?.trim() === "") {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: `Missing required production environment variable: ${key}`,
          });
        }
      }

      if ((env.JWT_ACCESS_SECRET?.length ?? 0) < 32) {
        ctx.addIssue({
          code: "custom",
          path: ["JWT_ACCESS_SECRET"],
          message: "JWT_ACCESS_SECRET must contain at least 32 characters in production.",
        });
      }

      if ((env.JWT_REFRESH_SECRET?.length ?? 0) < 32) {
        ctx.addIssue({
          code: "custom",
          path: ["JWT_REFRESH_SECRET"],
          message: "JWT_REFRESH_SECRET must contain at least 32 characters in production.",
        });
      }

      if (env.OTP_HMAC_SECRET && env.OTP_HMAC_SECRET.length < 32) {
        ctx.addIssue({
          code: "custom",
          path: ["OTP_HMAC_SECRET"],
          message: "OTP_HMAC_SECRET must contain at least 32 characters in production.",
        });
      }
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid server configuration: ${details}`);
}

const env = parsed.data;

const config = {
  env: env.NODE_ENV,
  port: env.PORT,
  database_url: env.DATABASE_URL || "",
  app_url: env.APP_URL,
  bcrypt_salt_rounds: env.BCRYPT_SALT_ROUNDS,
  jwt: {
    access_secret:
      env.JWT_ACCESS_SECRET || "buildfast_dev_access_secret_key_change_in_prod",
    refresh_secret:
      env.JWT_REFRESH_SECRET || "buildfast_dev_refresh_secret_key_change_in_prod",
    access_expires_in: env.JWT_ACCESS_EXPIRES_IN,
    refresh_expires_in: env.JWT_REFRESH_EXPIRES_IN,
  },
  google: {
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
  },
  resend: {
    api_key: env.RESEND_API_KEY,
    sender_email: env.SENDER_EMAIL,
  },
  stripe: {
    secret_key: env.STRIPE_SECRET_KEY,
    webhook_secret: env.STRIPE_WEBHOOK_SECRET,
    pro_price_id: env.STRIPE_PRO_PRICE_ID,
    business_price_id: env.STRIPE_BUSINESS_PRICE_ID,
  },
  security: {
    rate_limit_hash_secret: env.RATE_LIMIT_HASH_SECRET || "",
    cookie_same_site: env.COOKIE_SAME_SITE,
    trust_proxy: env.TRUST_PROXY === "1" || env.VERCEL === "1",
  },
  otp: {
    ...OTP_CONFIG,
    hmac_secret:
      env.OTP_HMAC_SECRET ||
      env.RATE_LIMIT_HASH_SECRET ||
      env.JWT_ACCESS_SECRET ||
      "buildfast_dev_otp_hmac_secret_key_change_in_prod",
  },
} as const;

export default config;
