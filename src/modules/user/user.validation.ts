import { z } from "zod";
import {
  emailSchema,
  optionalWebUrlSchema,
  passwordSchema,
  plainTextSchema,
  usernameSchema,
} from "../../utils/zodHelpers";

// Role is intentionally omitted; .strict() rejects mass-assignment / role injection.
export const registerUserSchema = z
  .object({
    name: plainTextSchema("Name", 1, 255),
    username: usernameSchema,
    email: emailSchema,
    password: passwordSchema(6),
    profilePhoto: optionalWebUrlSchema(2000, true, "Profile photo"),
    bio: plainTextSchema("Bio", 0, 300).nullable().optional(),
    website: optionalWebUrlSchema(255, false, "Website"),
    location: plainTextSchema("Location", 0, 100).nullable().optional(),
  })
  .strict();

// Email and role are intentionally omitted; .strict() blocks direct changes without verification.
export const updateProfileSchema = z
  .object({
    name: plainTextSchema("Name", 1, 255).optional(),
    username: usernameSchema.optional(),
    profilePhoto: optionalWebUrlSchema(2000, true, "Profile photo"),
    bio: plainTextSchema("Bio", 0, 300).nullable().optional(),
    website: optionalWebUrlSchema(255, false, "Website"),
    location: plainTextSchema("Location", 0, 100).nullable().optional(),
  })
  .strict();
