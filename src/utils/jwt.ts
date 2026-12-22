import jwt, { JwtPayload, SignOptions } from "jsonwebtoken";

export interface IJwtUserPayload {
  id: string;
  name: string;
  email: string;
  role: string;
  sessionVersion: number;
}

const createToken = (
  payload: IJwtUserPayload,
  secret: string,
  expiresIn: string
): string => {
  return jwt.sign(payload, secret, {
    algorithm: "HS256",
    expiresIn,
  } as SignOptions);
};

const verifyToken = (
  token: string,
  secret: string
): { success: boolean; data?: JwtPayload | string; message?: string } => {
  try {
    const verified = jwt.verify(token, secret, { algorithms: ["HS256"] });
    return {
      success: true,
      data: verified,
    };
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : "Invalid token",
    };
  }
};

export const jwtUtils = {
  createToken,
  verifyToken,
};
