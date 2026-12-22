import { Router } from "express";
import { Role } from "@prisma/client";
import { auth } from "../../middlewares/auth";
import { validateRequest } from "../../middlewares/validateRequest";
import { userController } from "./user.controller";
import { registerUserSchema, updateProfileSchema } from "./user.validation";

const router = Router();

router.post(
  "/register",
  validateRequest(registerUserSchema),
  userController.registerUser
);

router.get("/me", auth(Role.USER, Role.ADMIN), userController.getMyProfile);

router.put(
  "/my-profile",
  auth(Role.USER, Role.ADMIN),
  validateRequest(updateProfileSchema),
  userController.updateMyProfile
);

export const userRoutes = router;
