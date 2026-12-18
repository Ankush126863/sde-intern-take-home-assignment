import type { DataService } from "../data/data.service.js";
import type { AuthorizationService } from "./authorization.service.js";
import type { Role, SessionPublic, SessionRecord } from "../types.js";
import { parseIsoTimestampMs } from "../utils/date.utils.js";
import { AppError } from "../utils/response.utils.js";
import {
  optionalString,
  requireNonEmptyString,
} from "../utils/validation.utils.js";

const VALID_STATUS_FILTERS = new Set(["upcoming", "past"]);

/**
 * Maps internal SessionRecord to the public contract defined in sample_calls.json.
 * Never exposes internal_note or mentor_id.
 */
export function toPublicSession(session: SessionRecord): SessionPublic {
  const familySummary =
    typeof session.summary_for_family === "string" &&
    session.summary_for_family.trim().length > 0
      ? session.summary_for_family
      : null;

  return {
    session_id: session.session_id,
    student_id: session.student_id,
    type: session.type,
    mentor_name: session.mentor_name,
    start: session.start,
    duration_min: session.duration_min,
    status: session.status,
    summary: familySummary,
  };
}

export class SessionService {
  constructor(
    private readonly dataService: DataService,
    private readonly authService: AuthorizationService
  ) {}

  public listSessions(
    callerId: string,
    role: Role,
    args: Record<string, unknown>
  ): { sessions: SessionPublic[] } {
    const studentId = requireNonEmptyString(args["student_id"], "student_id");
    const rawStatus = optionalString(args["status"], "status");

    let statusFilter: "upcoming" | "past" | undefined;
    if (rawStatus !== undefined) {
      const trimmed = rawStatus.trim();
      if (!VALID_STATUS_FILTERS.has(trimmed)) {
        throw new AppError(
          "invalid_request",
          "'status' must be 'upcoming' or 'past' when provided."
        );
      }
      statusFilter = trimmed as "upcoming" | "past";
    }

    // Enforce authorization before accessing sessions
    this.authService.authorizeStudentAccess(callerId, role, studentId);

    const meta = this.dataService.getMeta();
    const nowMs = parseIsoTimestampMs(meta.now);
    if (nowMs === null) {
      throw new Error("Invalid 'now' timestamp in meta.json");
    }

    const studentSessions = this.dataService
      .getSessions()
      .filter((s) => s.student_id === studentId)
      .filter((s) => {
        const startMs = parseIsoTimestampMs(s.start);
        if (startMs === null) {
          return false;
        }
        if (statusFilter === "upcoming") {
          // Cancelled sessions are not upcoming sessions even if dated in the future
          return startMs >= nowMs && s.status !== "cancelled";
        }
        if (statusFilter === "past") {
          // Past sessions include any session whose start time is before now,
          // preserving explicit status values (including past 'scheduled' sessions like S006)
          return startMs < nowMs;
        }
        return true;
      })
      .sort((a, b) => {
        const aMs = parseIsoTimestampMs(a.start) ?? 0;
        const bMs = parseIsoTimestampMs(b.start) ?? 0;
        return aMs - bMs;
      });

    return {
      sessions: studentSessions.map(toPublicSession),
    };
  }
}
