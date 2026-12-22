import { z } from "zod";
import { registerUserSchema, updateProfileSchema } from "./user.validation";

export type IRegisterUserPayload = z.infer<typeof registerUserSchema>;
export type IUpdateProfilePayload = z.infer<typeof updateProfileSchema>;
