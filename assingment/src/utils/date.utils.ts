import { AppError } from "./response.utils.js";

const IST_OFFSET_MINUTES = 5 * 60 + 30;
const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60 * 1000;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Parses progress_logs.json date values.
 * The dataset primarily uses YYYY-MM-DD, with a few Indian-format DD/MM/YYYY entries (e.g. 17/12/2026).
 * Returns canonical YYYY-MM-DD or null if unparseable.
 */
export function normalizeDatasetLogDate(raw: string): string | null {
  const trimmed = raw.trim();

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      return null;
    }
    return `${year}-${pad2(month)}-${pad2(day)}`;
  }

  const slashMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (slashMatch) {
    const day = Number(slashMatch[1]);
    const month = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      return null;
    }
    return `${year}-${pad2(month)}-${pad2(day)}`;
  }

  return null;
}

/**
 * Parses strict YYYY-MM-DD dates from caller arguments (e.g., get_progress from/to).
 * Rejects slash-formatted dates (DD/MM/YYYY vs MM/DD/YYYY) to avoid ambiguous interpretation.
 */
export function parseStrictIsoDate(raw: string, fieldName: string): string {
  const trimmed = raw.trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!isoMatch) {
    if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(trimmed)) {
      throw new AppError(
        "invalid_request",
        `'${fieldName}' uses an ambiguous slash date format; use YYYY-MM-DD.`
      );
    }
    throw new AppError(
      "invalid_request",
      `'${fieldName}' must be a valid YYYY-MM-DD date.`
    );
  }

  const year = Number(isoMatch[1]);
  const month = Number(isoMatch[2]);
  const day = Number(isoMatch[3]);
  if (!isValidCalendarDate(year, month, day)) {
    throw new AppError("invalid_request", `'${fieldName}' is not a valid calendar date.`);
  }

  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/**
 * Parses an ISO-8601 timestamp into epoch milliseconds.
 * Returns null if invalid.
 */
export function parseIsoTimestampMs(raw: string): number | null {
  const trimmed = raw.trim();
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/.exec(
      trimmed
    );
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? "0");

  if (
    !isValidCalendarDate(year, month, day) ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  const ms = Date.parse(trimmed);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Parses caller-supplied new_datetime for reschedule_session.
 * - Date-only strings or natural language phrases -> needs_clarification
 * - ISO datetime with explicit offset (Z or ±HH:MM) -> parsed directly
 * - ISO datetime without offset (YYYY-MM-DDTHH:mm(:ss)?) -> interpreted in program timezone (+05:30)
 * - Anything malformed or out-of-range calendar values -> invalid_request
 */
export function parseRescheduleDatetime(raw: string): {
  epochMs: number;
  isoIst: string;
} {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new AppError("invalid_request", "'new_datetime' must be a non-empty ISO datetime string.");
  }

  // Date-only (no time of day specified) is ambiguous -> needs_clarification
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new AppError(
      "needs_clarification",
      "'new_datetime' specifies a date without a time. Please ask the user for an exact time (e.g. 2026-12-28T17:30:00+05:30)."
    );
  }

  // Vague/natural language phrases -> needs_clarification
  if (
    /^(tomorrow|today|next\s+\w+|morning|afternoon|evening|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(
      trimmed
    )
  ) {
    throw new AppError(
      "needs_clarification",
      "'new_datetime' is ambiguous. Please confirm the exact date and time in ISO-8601 format (e.g. 2026-12-28T17:30:00+05:30)."
    );
  }

  // ISO with explicit timezone offset
  const withTzMs = parseIsoTimestampMs(trimmed);
  if (withTzMs !== null) {
    return {
      epochMs: withTzMs,
      isoIst: formatEpochMsInIst(withTzMs),
    };
  }

  // ISO local datetime without timezone offset -> interpret in Asia/Kolkata (+05:30)
  const localMatch =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (localMatch) {
    const year = Number(localMatch[1]);
    const month = Number(localMatch[2]);
    const day = Number(localMatch[3]);
    const hour = Number(localMatch[4]);
    const minute = Number(localMatch[5]);
    const second = Number(localMatch[6] ?? "0");

    if (
      !isValidCalendarDate(year, month, day) ||
      hour > 23 ||
      minute > 59 ||
      second > 59
    ) {
      throw new AppError("invalid_request", "'new_datetime' is not a valid calendar date or time.");
    }

    const withIst = `${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}+05:30`;
    const epochMs = Date.parse(withIst);
    if (Number.isNaN(epochMs)) {
      throw new AppError("invalid_request", "'new_datetime' could not be parsed.");
    }
    return {
      epochMs,
      isoIst: withIst,
    };
  }

  throw new AppError(
    "invalid_request",
    "'new_datetime' must be a valid ISO-8601 datetime (e.g. 2026-12-28T17:30:00+05:30)."
  );
}

export function formatEpochMsInIst(epochMs: number): string {
  const istDate = new Date(epochMs + IST_OFFSET_MS);
  const year = istDate.getUTCFullYear();
  const month = pad2(istDate.getUTCMonth() + 1);
  const day = pad2(istDate.getUTCDate());
  const hour = pad2(istDate.getUTCHours());
  const minute = pad2(istDate.getUTCMinutes());
  const second = pad2(istDate.getUTCSeconds());
  return `${year}-${month}-${day}T${hour}:${minute}:${second}+05:30`;
}

export function getIstDateParts(epochMs: number): {
  year: number;
  month: number;
  day: number;
  yearMonth: string;
} {
  const istDate = new Date(epochMs + IST_OFFSET_MS);
  const year = istDate.getUTCFullYear();
  const month = istDate.getUTCMonth() + 1;
  const day = istDate.getUTCDate();
  return {
    year,
    month,
    day,
    yearMonth: `${year}-${pad2(month)}`,
  };
}

/**
 * Checks FAQ F016: "There are no sessions from 30 December to 3 January."
 */
export function isWithinWinterBreakIst(epochMs: number): boolean {
  const { month, day } = getIstDateParts(epochMs);
  return (month === 12 && day >= 30) || (month === 1 && day <= 3);
}
