import { Response } from "express";

export type TMeta = {
  page: number;
  limit: number;
  total: number;
};

export type TResponseData<T> = {
  success: boolean;
  statusCode: number;
  message: string;
  data: T;
  meta?: TMeta;
};

export const sendResponse = <T>(res: Response, payload: TResponseData<T>) => {
  res.status(payload.statusCode).json({
    success: payload.success,
    statusCode: payload.statusCode,
    message: payload.message,
    data: payload.data,
    ...(payload.meta !== undefined && { meta: payload.meta }),
  });
};
