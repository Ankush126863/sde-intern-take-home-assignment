import type { NextFunction, Request, Response } from "express";
import { AppError, errorResponse } from "../utils/response.utils.js";

export function errorMiddleware(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json(errorResponse(err.code, err.message));
    return;
  }

  // Handle malformed JSON request bodies from express.json()
  if (
    err instanceof SyntaxError &&
    "status" in err &&
    (err as { status?: number }).status === 400
  ) {
    res
      .status(400)
      .json(errorResponse("invalid_request", "Malformed JSON in request body."));
    return;
  }

  // Never leak stack traces or internal details
  res
    .status(500)
    .json(errorResponse("invalid_request", "An unexpected internal error occurred."));
}
