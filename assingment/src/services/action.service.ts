import type { DataService } from "../data/data.service.js";
import type { AuthorizationService } from "./authorization.service.js";
import { toPublicSession } from "./session.service.js";
import type {
  EscalationRecord,
  FeedbackRecord,
  Role,
  SessionPublic,
} from "../types.js";
import {
  getIstDateParts,
  isWithinWinterBreakIst,
  parseIsoTimestampMs,
  parseRescheduleDatetime,
} from "../utils/date.utils.js";
import { AppError } from "../utils/response.utils.js";
import { requireNonEmptyString } from "../utils/validation.utils.js";

const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
const MONTHLY_RESCHEDULE_LIMIT = 3;

export class ActionService {
  constructor(
    private readonly dataService: DataService,
    private readonly authService: AuthorizationService
  ) {}

  public rescheduleSession(
    callerId: string,
    role: Role,
    args: Record<string, unknown>
  ): { session: SessionPublic } {
    this.authService.verifyCaller(callerId, role);

    const sessionId = requireNonEmptyString(args["session_id"], "session_id");
    const rawNewDatetime = requireNonEmptyString(
      args["new_datetime"],
      "new_datetime"
    );

    const sessions = this.dataService.getSessions();
    const sessionIndex = sessions.findIndex((s) => s.session_id === sessionId);
    if (sessionIndex === -1) {
      throw new AppError("not_found", `Session '${sessionId}' was not found.`);
    }

    const session = sessions[sessionIndex];
    if (!session) {
      throw new AppError("not_found", `Session '${sessionId}' was not found.`);
    }

    // Authorize caller against the student who owns the session
    const student = this.authService.authorizeStudentAccess(
      callerId,
      role,
      session.student_id
    );

    if (student.status !== "active") {
      throw new AppError(
        "invalid_request",
        `Cannot reschedule sessions while student '${student.student_id}' has status '${student.status}'.`
      );
    }

    if (session.status !== "scheduled") {
      throw new AppError(
        "invalid_request",
        `Session '${session.session_id}' cannot be rescheduled because its status is '${session.status}'.`
      );
    }

    const meta = this.dataService.getMeta();
    const nowMs = parseIsoTimestampMs(meta.now);
    const currentStartMs = parseIsoTimestampMs(session.start);
    if (nowMs === null || currentStartMs === null) {
      throw new Error("Invalid timestamp encountered in dataset.");
    }

    if (currentStartMs < nowMs) {
      throw new AppError(
        "invalid_request",
        `Session '${session.session_id}' is in the past and cannot be rescheduled.`
      );
    }

    // FAQ F017 (supersedes F002): Sessions require at least 12 hours' notice
    if (currentStartMs - nowMs < TWELVE_HOURS_MS) {
      throw new AppError(
        "invalid_request",
        "Sessions require at least 12 hours' notice before the scheduled start time to reschedule."
      );
    }

    // Parse & validate requested new_datetime (throws needs_clarification if ambiguous)
    const { epochMs: newStartMs, isoIst: newStartIso } =
      parseRescheduleDatetime(rawNewDatetime);

    if (newStartMs <= nowMs) {
      throw new AppError(
        "invalid_request",
        "New session datetime must be in the future."
      );
    }

    if (newStartMs === currentStartMs) {
      throw new AppError(
        "invalid_request",
        "New session datetime is the same as the current scheduled time."
      );
    }

    // FAQ F016: Winter break from 30 December to 3 January
    if (isWithinWinterBreakIst(newStartMs)) {
      throw new AppError(
        "invalid_request",
        "No sessions can be scheduled during the winter break (30 December to 3 January)."
      );
    }

    // FAQ F017: Up to 3 reschedules per student per calendar month
    const currentYearMonth = getIstDateParts(nowMs).yearMonth;
    const reschedulesThisMonth = this.dataService
      .getActionLogs()
      .filter((entry) => {
        if (
          entry.tool !== "reschedule_session" ||
          entry.student_id !== student.student_id
        ) {
          return false;
        }
        const entryMs = parseIsoTimestampMs(entry.timestamp);
        return (
          entryMs !== null &&
          getIstDateParts(entryMs).yearMonth === currentYearMonth
        );
      }).length;

    if (reschedulesThisMonth >= MONTHLY_RESCHEDULE_LIMIT) {
      throw new AppError(
        "invalid_request",
        `Student '${student.student_id}' has reached the monthly limit of ${MONTHLY_RESCHEDULE_LIMIT} session reschedules.`
      );
    }

    // Check student and mentor scheduling conflicts against active scheduled sessions
    const newEndMs = newStartMs + session.duration_min * 60_000;
    for (const other of sessions) {
      if (
        other.session_id === session.session_id ||
        other.status !== "scheduled"
      ) {
        continue;
      }
      const otherStartMs = parseIsoTimestampMs(other.start);
      if (otherStartMs === null) {
        continue;
      }
      const otherEndMs = otherStartMs + other.duration_min * 60_000;
      const overlaps = newStartMs < otherEndMs && newEndMs > otherStartMs;
      if (!overlaps) {
        continue;
      }

      if (other.student_id === session.student_id) {
        throw new AppError(
          "invalid_request",
          `Scheduling conflict: student '${session.student_id}' already has session '${other.session_id}' at that time.`
        );
      }

      if (other.mentor_id === session.mentor_id) {
        throw new AppError(
          "invalid_request",
          `Scheduling conflict: mentor '${session.mentor_name}' already has another session at that time.`
        );
      }
    }

    const oldStart = session.start;
    const updatedSession = {
      ...session,
      start: newStartIso,
    };

    const updatedSessions = [...sessions];
    updatedSessions[sessionIndex] = updatedSession;
    this.dataService.saveSessions(updatedSessions);

    this.dataService.appendActionLog({
      timestamp: meta.now,
      tool: "reschedule_session",
      caller_id: callerId,
      role,
      student_id: student.student_id,
      details: {
        session_id: session.session_id,
        old_start: oldStart,
        new_start: newStartIso,
      },
    });

    return {
      session: toPublicSession(updatedSession),
    };
  }

  public escalateToCoach(
    callerId: string,
    role: Role,
    args: Record<string, unknown>
  ): {
    task: {
      task_id: string;
      student_id: string;
      coach_id: string;
      reason: string;
    };
  } {
    const studentId = requireNonEmptyString(args["student_id"], "student_id");
    const reason = requireNonEmptyString(args["reason"], "reason");
    const summary = requireNonEmptyString(args["summary"], "summary");

    if (reason.length > 100) {
      throw new AppError(
        "invalid_request",
        "'reason' must be 100 characters or fewer."
      );
    }

    const student = this.authService.authorizeStudentAccess(
      callerId,
      role,
      studentId
    );

    const coach = this.dataService
      .getCoaches()
      .find((c) => c.coach_id === student.coach_id);
    if (!coach) {
      throw new AppError(
        "not_found",
        `No valid assigned coach found for student '${student.student_id}'.`
      );
    }

    const meta = this.dataService.getMeta();
    const escalations = this.dataService.getEscalations();
    const taskId = `T-${String(escalations.length + 1).padStart(4, "0")}`;

    const record: EscalationRecord = {
      task_id: taskId,
      student_id: student.student_id,
      coach_id: coach.coach_id,
      caller_id: callerId,
      role,
      reason,
      summary,
      created_at: meta.now,
    };

    this.dataService.saveEscalations([...escalations, record]);

    this.dataService.appendActionLog({
      timestamp: meta.now,
      tool: "escalate_to_coach",
      caller_id: callerId,
      role,
      student_id: student.student_id,
      details: {
        task_id: taskId,
        coach_id: coach.coach_id,
        reason,
        summary,
      },
    });

    return {
      task: {
        task_id: taskId,
        student_id: student.student_id,
        coach_id: coach.coach_id,
        reason,
      },
    };
  }

  public logFeedback(
    callerId: string,
    role: Role,
    args: Record<string, unknown>
  ): {
    feedback: {
      feedback_id: string;
      student_id: string;
    };
  } {
    const studentId = requireNonEmptyString(args["student_id"], "student_id");
    const rawText = args["text"];
    if (typeof rawText !== "string" || rawText.trim().length === 0) {
      throw new AppError(
        "invalid_request",
        "'text' must be a non-empty string."
      );
    }

    const student = this.authService.authorizeStudentAccess(
      callerId,
      role,
      studentId
    );

    const meta = this.dataService.getMeta();
    const existingFeedback = this.dataService.getFeedback();
    const feedbackId = `FB-${String(existingFeedback.length + 1).padStart(4, "0")}`;

    // Preserve the original feedback text verbatim
    const record: FeedbackRecord = {
      feedback_id: feedbackId,
      student_id: student.student_id,
      caller_id: callerId,
      role,
      text: rawText,
      created_at: meta.now,
    };

    this.dataService.saveFeedback([...existingFeedback, record]);

    this.dataService.appendActionLog({
      timestamp: meta.now,
      tool: "log_feedback",
      caller_id: callerId,
      role,
      student_id: student.student_id,
      details: {
        feedback_id: feedbackId,
        text: rawText,
      },
    });

    return {
      feedback: {
        feedback_id: feedbackId,
        student_id: student.student_id,
      },
    };
  }
}
