import { NextFunction, Request, Response } from "express";
import { HttpError } from "../utils/http-error";
import multer from "multer";

export function errorMiddleware(
  err: Error,
  req: Request,
  res: Response,
  next: NextFunction
) {

  const status = err instanceof HttpError ? err.statusCode :
    err instanceof multer.MulterError ? 400 :
    err.message === "Only .igc files are allowed" ? 400 : 500;
  if (status >= 500) console.error(err);

  res.status(status).json({
    message: err.message
  });

}
