import type { ErrorCode } from "../types.js";

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;

  constructor(code: ErrorCode, message: string, statusCode?: number) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.statusCode = statusCode ?? AppError.defaultStatusForCode(code);
  }

  private static defaultStatusForCode(code: ErrorCode): number {
    switch (code) {
      case "forbidden":
        return 403;
      case "not_found":
        return 404;
      case "invalid_request":
      case "needs_clarification":
        return 400;
    }
  }
}

export function successResponse<T>(data: T): { ok: true; data: T } {
  return { ok: true, data };
}

export function errorResponse(
  code: ErrorCode,
  message: string
): { ok: false; error: { code: ErrorCode; message: string } } {
  return {
    ok: false,
    error: { code, message },
  };
}
