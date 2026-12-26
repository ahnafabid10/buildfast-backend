import cookieParser from "cookie-parser";
import cors from "cors";
import express, { Application } from "express";
import config from "./config";
import { OTP_CONFIG } from "./config/otp.config";
import { errorHandler } from "./middlewares/errorHandler";
import {
  allowedOrigins,
  csrfProtection,
  rateLimit,
  securityHeaders,
} from "./middlewares/security";
import { authRoutes } from "./modules/auth/auth.route";
import { userRoutes } from "./modules/user/user.route";

const app: Application = express();

app.disable("x-powered-by");
app.set("trust proxy", config.security.trust_proxy ? 1 : false);

app.use(securityHeaders);
app.use(
  cors({
    origin: allowedOrigins(),
    credentials: true,
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  })
);

app.use(express.json({ limit: "256kb" }));
app.use(express.urlencoded({ extended: false, limit: "64kb" }));
app.use(cookieParser());
app.use(csrfProtection);

const mutationLimit = rateLimit("mutations", 90);
app.use("/api", (req, res, next) =>
  ["GET", "HEAD", "OPTIONS"].includes(req.method)
    ? next()
    : mutationLimit(req, res, next)
);

app.get("/", (_req, res) => {
  res.json({ service: "BuildFast API", status: "ok" });
});

app.use(
  "/api/users/register",
  rateLimit("otp-send-ip", OTP_CONFIG.maxSendsPerIpPerHour, OTP_CONFIG.ipSendWindowMs),
  rateLimit("register", 5, 3_600_000)
);
app.use("/api/users", userRoutes);
app.use("/api/auth", authRoutes);

app.use((_req, res) => {
  res.status(404).json({
    success: false,
    statusCode: 404,
    message: "This endpoint does not exist.",
  });
});

app.use(errorHandler);

export default app;
