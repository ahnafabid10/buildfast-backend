import cookieParser from "cookie-parser";
import cors from "cors";
import express, { Application } from "express";
import config from "./app/config";
import { errorHandler } from "./app/middleware/errorHandler";
import {
  allowedOrigins,
  csrfProtection,
  rateLimit,
  securityHeaders,
} from "./app/middleware/security";
import { IndexRoutes } from "./app/routes";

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

// Stripe webhook requires the raw JSON buffer for signature verification.
app.use(
  "/api/payments/stripe/webhook",
  express.raw({ type: "application/json", limit: "1mb" })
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

app.use("/api", IndexRoutes);

app.use((_req, res) => {
  res.status(404).json({
    success: false,
    statusCode: 404,
    message: "This endpoint does not exist.",
  });
});

app.use(errorHandler);

export default app;
