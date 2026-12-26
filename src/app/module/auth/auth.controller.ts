import { CookieOptions, Request, Response } from "express";
import httpStatus from "http-status";
import config from "../../config";
import { prisma } from "../../lib/prisma";
import { catchAsync } from "../../shared/catchAsync";
import { jwtUtils } from "../../utils/jwt";
import { sendResponse } from "../../shared/sendResponse";
import { authService } from "./auth.service";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * ONE_DAY_MS;

const cookieOptions: CookieOptions = {
  httpOnly: true,
  secure: config.env === "production",
  sameSite: config.security.cookie_same_site,
  path: "/",
};

const setAuthCookies = (res: Response, accessToken: string, refreshToken?: string) => {
  res.cookie("accessToken", accessToken, { ...cookieOptions, maxAge: ONE_DAY_MS });
  if (refreshToken) {
    res.cookie("refreshToken", refreshToken, {
      ...cookieOptions,
      maxAge: THIRTY_DAYS_MS,
    });
  }
};

const loginUser = catchAsync(async (req: Request, res: Response) => {
  const result = await authService.loginUser(req.body);
  setAuthCookies(res, result.accessToken, result.refreshToken);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Logged in successfully.",
    data: { user: result.user },
  });
});

const googleLogin = catchAsync(async (req: Request, res: Response) => {
  const result = await authService.googleLogin(req.body);
  setAuthCookies(res, result.accessToken, result.refreshToken);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Logged in with Google.",
    data: { user: result.user },
  });
});

const refreshToken = catchAsync(async (req: Request, res: Response) => {
  const result = await authService.refreshToken(req.cookies?.refreshToken);
  setAuthCookies(res, result.accessToken);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Session refreshed.",
    data: { refreshed: true },
  });
});

const logout = catchAsync(async (req: Request, res: Response) => {
  const token = req.cookies?.refreshToken;
  if (token) {
    const verified = jwtUtils.verifyToken(token, config.jwt.refresh_secret);
    if (
      verified.success &&
      verified.data &&
      typeof verified.data !== "string" &&
      typeof verified.data.id === "string"
    ) {
      await prisma.user.updateMany({
        where: {
          id: verified.data.id,
          sessionVersion: verified.data.sessionVersion ?? 0,
        },
        data: { sessionVersion: { increment: 1 } },
      });
    }
  }

  res.clearCookie("accessToken", cookieOptions);
  res.clearCookie("refreshToken", cookieOptions);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Logged out.",
    data: null,
  });
});

const verifyEmail = catchAsync(async (req: Request, res: Response) => {
  const result = await authService.verifyEmail(req.body.email, req.body.otp);
  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: result.message,
    data: null,
  });
});

const resendVerificationOtp = catchAsync(async (req: Request, res: Response) => {
  const result = await authService.resendVerificationOtp(req.body.email);
  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: result.message,
    data: { cooldownSeconds: result.cooldownSeconds },
  });
});

const forgotPassword = catchAsync(async (req: Request, res: Response) => {
  const result = await authService.forgotPassword(req.body.email);
  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: result.message,
    data: null,
  });
});

const resetPassword = catchAsync(async (req: Request, res: Response) => {
  const result = await authService.resetPassword(
    req.body.email,
    req.body.otp,
    req.body.newPassword
  );
  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: result.message,
    data: null,
  });
});

export const authController = {
  loginUser,
  googleLogin,
  refreshToken,
  logout,
  verifyEmail,
  resendVerificationOtp,
  forgotPassword,
  resetPassword,
};
