import type { Role, ToolRequestBody } from "../types.js";
import { AppError } from "./response.utils.js";

const VALID_ROLES: ReadonlySet<string> = new Set(["teen", "parent", "coach"]);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function requireNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AppError("invalid_request", `'${fieldName}' must be a non-empty string.`);
  }
  return value.trim();
}

export function optionalString(value: unknown, fieldName: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new AppError("invalid_request", `'${fieldName}' must be a string.`);
  }
  return value;
}

export function normalizeWhitespaceAndLower(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function parseToolRequestBody(body: unknown): ToolRequestBody {
  if (!isPlainObject(body)) {
    throw new AppError("invalid_request", "Request body must be a JSON object.");
  }

  const callerId = requireNonEmptyString(body["caller_id"], "caller_id");

  const rawRole = body["role"];
  if (typeof rawRole !== "string" || !VALID_ROLES.has(rawRole)) {
    throw new AppError(
      "invalid_request",
      "'role' must be one of 'teen', 'parent', or 'coach'."
    );
  }

  const rawArgs = body["args"];
  let args: Record<string, unknown>;
  if (rawArgs === undefined) {
    args = {};
  } else if (isPlainObject(rawArgs)) {
    args = rawArgs;
  } else {
    throw new AppError("invalid_request", "'args' must be a JSON object.");
  }

  return {
    caller_id: callerId,
    role: rawRole as Role,
    args,
  };
}
