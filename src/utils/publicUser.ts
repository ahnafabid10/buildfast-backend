// Authentication secrets and OTP fields must never be exposed in user responses.
export const publicUserSelect = {
  id: true,
  name: true,
  username: true,
  role: true,
  profilePhoto: true,
  bio: true,
  website: true,
  location: true,
  createdAt: true,
} as const;

export const privateUserSelect = {
  ...publicUserSelect,
  email: true,
  activeStatus: true,
  isVerified: true,
  updatedAt: true,
} as const;
