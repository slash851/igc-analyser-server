import { NextFunction, Request, Response } from "express";
import { verifyToken } from "../utils/jwt";

declare global {
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

export function authMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
) {

  const header = req.headers.authorization;

  if (!header) {
    return res.status(401).json({
      message: "Unauthorized"
    });
  }

  const token = header.replace("Bearer ", "");

  try {

    const payload = verifyToken(token);

    req.userId = payload.userId;

    next();

  } catch {

    return res.status(401).json({
      message: "Invalid token"
    });

  }

}