import { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { HttpError } from "../errorHelpers/HttpError";

interface IValidationIssue {
  field: string;
  message: string;
}

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  let status = 500;
  let message = "The service is temporarily unavailable. Please try again.";
  let code: string | undefined;
  let errors: IValidationIssue[] | undefined;
  let retryAfterSeconds: number | undefined;
  let remainingAttempts: number | undefined;

  if (error instanceof ZodError) {
    status = 400;
    code = "VALIDATION_ERROR";
    message = error.issues[0]?.message || "Invalid request data.";
    errors = error.issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message,
    }));
  } else if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
    status = 409;
    code = "P2002";
    message = "This value already exists. Please choose another.";
  } else if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
    status = 404;
    code = "P2025";
    message = "Content not found.";
  } else if (error && typeof error === "object" && "code" in error && error.code === "P2034") {
    status = 409;
    code = "P2034";
    message = "Another update is in progress. Please try again.";
  } else if (error instanceof Error && error.name === "PrismaClientValidationError") {
    status = 400;
    message = "Invalid request.";
  } else if (error instanceof HttpError) {
    status = error.statusCode;
    message = error.message;
    code = error.code;
    if (error.details) {
      if (typeof error.details.retryAfterSeconds === "number") {
        retryAfterSeconds = Math.max(1, Math.ceil(error.details.retryAfterSeconds));
        res.set("Retry-After", String(retryAfterSeconds));
      }
      if (typeof error.details.remainingAttempts === "number") {
        remainingAttempts = error.details.remainingAttempts;
      }
    }
  } else if (
    error instanceof SyntaxError &&
    "status" in error &&
    Number((error as { status?: unknown }).status) === 400
  ) {
    status = 400;
    code = "INVALID_JSON";
    message = "Invalid JSON payload.";
  } else {
    const rawStatus =
      error && typeof error === "object"
        ? Number(
            (error as { statusCode?: unknown; status?: unknown }).statusCode ||
              (error as { status?: unknown }).status
          )
        : 500;
    status = rawStatus && rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
    if (status < 500 && error instanceof Error && error.message) {
      message = error.message;
    }
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      typeof (error as { code?: unknown }).code === "string"
    ) {
      code = (error as { code: string }).code;
    }
  }

  if (status >= 500) {
    const errName = error instanceof Error ? error.name : "UnknownError";
    const errCode =
      error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code || "")
        : "";
    console.error("Request failed:", errName, errCode);
    message = "The service is temporarily unavailable. Please try again.";
    code = undefined;
    errors = undefined;
    retryAfterSeconds = undefined;
    remainingAttempts = undefined;
  }

  res.status(status).json({
    success: false,
    statusCode: status,
    message,
    ...(code ? { code } : {}),
    ...(typeof retryAfterSeconds === "number" ? { retryAfterSeconds } : {}),
    ...(typeof remainingAttempts === "number" ? { remainingAttempts } : {}),
    ...(errors ? { errors } : {}),
  });
};
