import bcrypt from "bcrypt";
import config from "../../config";
import { prisma } from "../../lib/prisma";
import {
  generateOtp,
  hashOtp,
  sendVerificationOtpEmail,
} from "../../utils/email.service";
import { HttpError } from "../../utils/HttpError";
import { privateUserSelect } from "../../utils/publicUser";
import { IRegisterUserPayload, IUpdateProfilePayload } from "./user.interface";

const EIGHT_HOURS_MS = 8 * 60 * 60 * 1000;

const registerUserIntoDB = async (payload: IRegisterUserPayload) => {
  const { name, username, email, password, profilePhoto, bio, website, location } =
    payload;

  const existing = await prisma.user.findFirst({
    where: {
      OR: [{ username }, { email }],
    },
    select: { id: true },
  });

  if (existing) {
    throw new HttpError(409, "This email or username is already registered.");
  }

  const hashedPassword = await bcrypt.hash(password, config.bcrypt_salt_rounds);
  const otp = generateOtp();

  const user = await prisma.user.create({
    data: {
      name,
      username,
      email,
      password: hashedPassword,
      role: "USER",
      profilePhoto: profilePhoto || null,
      bio: bio || null,
      website: website || null,
      location: location || null,
      verificationOtp: hashOtp(otp),
      verificationOtpExpires: new Date(Date.now() + EIGHT_HOURS_MS),
      otpSendCount: 1,
      otpFirstSentAt: new Date(),
    },
    select: privateUserSelect,
  });

  try {
    await sendVerificationOtpEmail(email, otp);
  } catch {
    console.error("Verification email delivery failed; resend remains available.");
  }

  return user;
};

const getMyProfileFromDB = async (id: string) => {
  const user = await prisma.user.findUnique({
    where: { id },
    select: privateUserSelect,
  });

  if (!user) {
    throw new HttpError(404, "User not found.");
  }

  return user;
};

const updateMyProfileInDB = async (id: string, payload: IUpdateProfilePayload) => {
  const data: Record<string, string | null> = {};

  if (payload.name !== undefined) {
    data.name = payload.name;
  }
  if (payload.username !== undefined) {
    data.username = payload.username;
  }
  if (payload.profilePhoto !== undefined) {
    data.profilePhoto = payload.profilePhoto || null;
  }
  if (payload.bio !== undefined) {
    data.bio = payload.bio || null;
  }
  if (payload.website !== undefined) {
    data.website = payload.website || null;
  }
  if (payload.location !== undefined) {
    data.location = payload.location || null;
  }

  return prisma.user.update({
    where: { id },
    data,
    select: privateUserSelect,
  });
};

export const userService = {
  registerUserIntoDB,
  getMyProfileFromDB,
  updateMyProfileInDB,
};
