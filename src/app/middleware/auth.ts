import { Request, RequestHandler } from "express";
import { Role } from "@prisma/client";
import config from "../config";
import { prisma } from "../lib/prisma";
import { catchAsync } from "../shared/catchAsync";
import { HttpError } from "../errorHelpers/HttpError";
import { jwtUtils } from "../utils/jwt";

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        name: string;
        email: string;
        role: Role;
      };
    }
  }
}

const requestToken = (req: Request): string | undefined => {
  if (req.headers.authorization?.startsWith("Bearer ")) {
    return req.headers.authorization.slice(7);
  }
  return req.cookies?.accessToken;
};

const resolveUser = async (req: Request) => {
  const token = requestToken(req);
  if (!token) return null;

  const verified = jwtUtils.verifyToken(token, config.jwt.access_secret);
  if (
    !verified.success ||
    !verified.data ||
    typeof verified.data === "string" ||
    typeof verified.data.id !== "string"
  ) {
    return null;
  }

  const user = await prisma.user.findUnique({
    where: { id: verified.data.id },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      activeStatus: true,
      sessionVersion: true,
    },
  });

  if (
    !user ||
    user.activeStatus === "BLOCKED" ||
    user.sessionVersion !== (verified.data.sessionVersion ?? 0)
  ) {
    return null;
  }

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };
};

export const auth = (...requiredRoles: Role[]): RequestHandler =>
  catchAsync(async (req, _res, next) => {
    const user = await resolveUser(req);
    if (!user) {
      throw new HttpError(401, "Please log in to continue.", "UNAUTHENTICATED");
    }

    if (requiredRoles.length > 0 && !requiredRoles.includes(user.role)) {
      throw new HttpError(
        403,
        "You do not have permission to access this resource.",
        "FORBIDDEN"
      );
    }

    req.user = user;
    next();
  });

export const optionalAuth = (): RequestHandler =>
  catchAsync(async (req, _res, next) => {
    const user = await resolveUser(req);
    if (user) {
      req.user = user;
    }
    next();
  });
