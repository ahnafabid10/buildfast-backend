import { ActiveStatus, Role } from "@prisma/client";
import { z } from "zod";
import {
  forgotPasswordSchema,
  googleLoginSchema,
  loginSchema,
  resendOtpSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from "./auth.validation";

export type ILoginUser = z.infer<typeof loginSchema>;
export type IGoogleLoginUser = z.infer<typeof googleLoginSchema>;
export type IVerifyEmailPayload = z.infer<typeof verifyEmailSchema>;
export type IResendOtpPayload = z.infer<typeof resendOtpSchema>;
export type IForgotPasswordPayload = z.infer<typeof forgotPasswordSchema>;
export type IResetPasswordPayload = z.infer<typeof resetPasswordSchema>;

export interface IAuthUser {
  id: string;
  name: string;
  username: string;
  email: string;
  role: Role;
  activeStatus: ActiveStatus;
  profilePhoto: string | null;
  bio: string | null;
  website: string | null;
  location: string | null;
  isVerified: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface IAuthResponse {
  accessToken: string;
  refreshToken: string;
  user: IAuthUser;
}
