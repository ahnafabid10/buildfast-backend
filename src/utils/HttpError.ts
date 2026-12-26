export interface IHttpErrorDetails {
  retryAfterSeconds?: number;
  remainingAttempts?: number;
}

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public code?: string,
    public details?: IHttpErrorDetails
  ) {
    super(message);
    this.name = "HttpError";
  }
}
