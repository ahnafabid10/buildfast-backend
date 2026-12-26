import { z } from "zod";

const CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;
const HTML_TAG_REGEX = /<\/?[a-z][^>]*>/i;

const ALLOWED_IMAGE_HOSTS = [
  "res.cloudinary.com",
  "images.unsplash.com",
  "avatars.githubusercontent.com",
];

export const RESERVED_USERNAMES = [
  "home",
  "login",
  "register",
  "verify-email",
  "forgot-password",
  "settings",
  "admin",
  "api",
  "pricing",
  "terms",
  "privacy",
  "dashboard",
] as const;

export const plainTextSchema = (name: string, min = 1, max = 255) =>
  z
    .string()
    .trim()
    .min(min, `${name} must be at least ${min} characters.`)
    .max(max, `${name} must be at most ${max} characters.`)
    .refine((value) => !CONTROL_CHAR_REGEX.test(value), {
      message: `${name} contains invalid control characters.`,
    })
    .refine((value) => !HTML_TAG_REGEX.test(value), {
      message: `${name} must be plain text, without HTML.`,
    });

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "Email must be at most 254 characters.")
  .refine((value) => !CONTROL_CHAR_REGEX.test(value) && !HTML_TAG_REGEX.test(value), {
    message: "A valid email address is required.",
  })
  .email("A valid email address is required.");

export const passwordSchema = (min = 6) =>
  z
    .string()
    .min(
      min,
      min === 1
        ? "Password is required."
        : `Password must be at least ${min} characters.`
    )
    .refine((value) => Buffer.byteLength(value, "utf8") <= 72, {
      message: "Password must be at most 72 bytes.",
    });

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Username must be at least 3 characters.")
  .max(50, "Username must be at most 50 characters.")
  .regex(/^[a-z0-9_]+$/, "Username can only contain lowercase letters, numbers, and underscores.")
  .refine(
    (value) =>
      !RESERVED_USERNAMES.includes(value as (typeof RESERVED_USERNAMES)[number]),
    { message: "This username is reserved." }
  );

export const otpSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Enter a valid six-digit code.");

export const webUrlSchema = (max = 500, imageOnly = false, name = "URL") =>
  z
    .string()
    .trim()
    .max(max, `${name} must be at most ${max} characters.`)
    .superRefine((value, ctx) => {
      let url: URL;
      try {
        url = new URL(value);
      } catch {
        ctx.addIssue({
          code: "custom",
          message: `${name} must be a complete https:// URL.`,
        });
        return;
      }

      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
        ctx.addIssue({
          code: "custom",
          message: `${name} must be an HTTP or HTTPS URL without embedded credentials.`,
        });
        return;
      }

      if (imageOnly) {
        const isAllowedHost =
          ALLOWED_IMAGE_HOSTS.includes(url.hostname) ||
          /(^|\.)googleusercontent\.com$/.test(url.hostname);

        if (url.protocol !== "https:" || !isAllowedHost) {
          ctx.addIssue({
            code: "custom",
            message: `${name} must use a supported HTTPS image host.`,
          });
          return;
        }

        if (/\.svg(?:$|\?)/i.test(url.pathname)) {
          ctx.addIssue({
            code: "custom",
            message: "SVG images are not supported.",
          });
        }
      }
    });

export const optionalWebUrlSchema = (max = 500, imageOnly = false, name = "URL") =>
  z.union([z.literal(""), webUrlSchema(max, imageOnly, name)]).nullable().optional();
