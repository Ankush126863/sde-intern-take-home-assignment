import { Router } from "express";
import type { DataService } from "../data/data.service.js";
import type { ActionService } from "../services/action.service.js";
import type { FaqService } from "../services/faq.service.js";
import type { ProgressService } from "../services/progress.service.js";
import type { RoadmapService } from "../services/roadmap.service.js";
import type { SessionService } from "../services/session.service.js";
import type { StudentService } from "../services/student.service.js";
import type { ToolDefinition } from "../types.js";
import { AppError, successResponse } from "../utils/response.utils.js";
import { parseToolRequestBody } from "../utils/validation.utils.js";

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "list_students",
    description:
      "Lists the students the authenticated caller is authorized to access. " +
      "Call this first when you need to discover a caller's student_id(s) or verify a student by name (e.g., for a parent with multiple children or a coach with multiple assigned students). " +
      "Optional argument: 'name' (case- and whitespace-insensitive substring filter applied only after authorization). " +
      "Permissions: teens see only themselves; parents see only their linked children; coaches see only their assigned students. " +
      "Never reveals whether unauthorized students exist. Returns 'forbidden' if caller_id/role is invalid, or 'invalid_request' if 'name' is not a string.",
    parameters: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description:
            "Optional partial or full student name to filter authorized results (case- and whitespace-insensitive).",
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: "get_roadmap",
    description:
      "Fetches a student's personal roadmap containing goals, milestones, due dates, and current statuses (done, in_progress, not_started). " +
      "Call this when the user asks about goals, milestones, or what is left on a student's plan. " +
      "Required argument: 'student_id'. " +
      "Permissions: caller must be the student, a linked parent, or the student's assigned coach. " +
      "Never invents missing goals or milestones and never alters stored statuses. " +
      "Errors: 'forbidden' if unauthorized for the student; 'not_found' if the authorized student does not yet have a roadmap; 'invalid_request' if student_id is missing or invalid.",
    parameters: {
      type: "object",
      properties: {
        student_id: {
          type: "string",
          description: "The ID of the student whose roadmap to fetch (e.g., 'ST001').",
        },
      },
      required: ["student_id"],
      additionalProperties: false,
    },
  },
  {
    name: "list_sessions",
    description:
      "Lists mentoring sessions for an authorized student, sorted earliest first, using the authoritative program clock. " +
      "Call this when asked about upcoming, past, or all scheduled/completed/cancelled sessions. " +
      "Required argument: 'student_id'. Optional argument: 'status' ('upcoming' or 'past'; omit to return all sessions). " +
      "Permissions: caller must be authorized for the student. Never returns internal coach/mentor notes or mentor IDs; only family-safe summaries are included. " +
      "Never assumes a past session with status 'scheduled' is completed—preserves explicit status values. " +
      "Errors: 'forbidden' if unauthorized; 'invalid_request' if student_id is missing or 'status' is not 'upcoming' or 'past'.",
    parameters: {
      type: "object",
      properties: {
        student_id: {
          type: "string",
          description: "The ID of the student whose sessions to list (e.g., 'ST001').",
        },
        status: {
          type: "string",
          enum: ["upcoming", "past"],
          description:
            "Optional time filter relative to the current program time: 'upcoming' (future non-cancelled sessions) or 'past' (sessions started before now).",
        },
      },
      required: ["student_id"],
      additionalProperties: false,
    },
  },
  {
    name: "get_progress",
    description:
      "Retrieves dated progress log entries for an authorized student, sorted chronologically (earliest first). " +
      "Call this when asked how a student is progressing or what happened in a given period. " +
      "Required argument: 'student_id'. Optional arguments: 'from' and 'to' (inclusive YYYY-MM-DD dates). " +
      "Permissions: caller must be authorized for the student. " +
      "Never guesses ambiguous slash dates in parameters (require YYYY-MM-DD) and never invents progress entries. " +
      "Errors: 'forbidden' if unauthorized; 'invalid_request' if student_id is missing, dates are malformed/ambiguous, or 'from' is after 'to'.",
    parameters: {
      type: "object",
      properties: {
        student_id: {
          type: "string",
          description: "The ID of the student whose progress logs to retrieve (e.g., 'ST012').",
        },
        from: {
          type: "string",
          description:
            "Optional inclusive start date in strict YYYY-MM-DD format (e.g., '2026-11-01').",
        },
        to: {
          type: "string",
          description:
            "Optional inclusive end date in strict YYYY-MM-DD format (e.g., '2026-12-21').",
        },
      },
      required: ["student_id"],
      additionalProperties: false,
    },
  },
  {
    name: "search_faqs",
    description:
      "Searches Alcovia program FAQs using deterministic keyword matching and returns relevant entries ordered by relevance. " +
      "Call this for general program questions (session length, rescheduling policy, refunds, workshops, winter break, support hours, etc.). " +
      "Required argument: 'query'. " +
      "Permissions: accessible to any verified teen, parent, or coach without student membership checks; however, internal coach-only FAQs are excluded for teens and parents. " +
      "Prefers newer updated_at policies when FAQs conflict and returns an empty list rather than guessing when no reliable match exists. " +
      "Errors: 'forbidden' if caller_id/role is invalid; 'invalid_request' if query is missing or empty.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Natural-language question or keywords to search against the FAQ knowledge base.",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "reschedule_session",
    description:
      "Reschedules an eligible upcoming scheduled session to a new ISO-8601 date and time, persisting the change and recording it in the action log. " +
      "Call this ONLY when the user explicitly wants to move a specific session and has provided an exact date and time. " +
      "Required arguments: 'session_id', 'new_datetime' (ISO-8601 datetime, e.g., '2026-12-28T17:30:00+05:30'). " +
      "Permissions: caller must be authorized for the student owning the session. " +
      "Never guesses missing times or vague phrases (returns 'needs_clarification'). Enforces eligibility (must be 'scheduled' and in the future), at least 12 hours' notice, max 3 reschedules per student per month, winter break blackout (30 Dec to 3 Jan), and student/mentor scheduling conflict checks. " +
      "Errors: 'forbidden' if unauthorized; 'not_found' if session_id does not exist; 'needs_clarification' if new_datetime lacks a time or is ambiguous; 'invalid_request' if past, cancelled/completed, <12h notice, winter break, quota exceeded, or scheduling conflict.",
    parameters: {
      type: "object",
      properties: {
        session_id: {
          type: "string",
          description: "The ID of the scheduled session to reschedule (e.g., 'S005').",
        },
        new_datetime: {
          type: "string",
          description:
            "Exact target start date and time in ISO-8601 format (e.g., '2026-12-28T17:30:00+05:30'). Do not pass vague text or date-only values.",
        },
      },
      required: ["session_id", "new_datetime"],
      additionalProperties: false,
    },
  },
  {
    name: "escalate_to_coach",
    description:
      "Creates an escalation task for a student's assigned coach and logs the action without sending external notifications. " +
      "Call this when a request requires human coach intervention (e.g., mentor change, programme pause, billing/policy exception, or sensitive student concern). " +
      "Required arguments: 'student_id', 'reason' (short category/reason label, e.g., 'mentor_change'), 'summary' (clear factual context for the coach). " +
      "Permissions: caller must be authorized for the student. Never invents a coach if none is assigned. " +
      "Errors: 'forbidden' if unauthorized; 'not_found' if the student has no valid assigned coach; 'invalid_request' if required arguments are missing or empty.",
    parameters: {
      type: "object",
      properties: {
        student_id: {
          type: "string",
          description: "The ID of the student the escalation concerns (e.g., 'ST009').",
        },
        reason: {
          type: "string",
          description:
            "Short reason code or label describing why the escalation is needed (e.g., 'mentor_change').",
        },
        summary: {
          type: "string",
          description:
            "Concise summary of the caller's request and relevant preferences or context for the coach.",
        },
      },
      required: ["student_id", "reason", "summary"],
      additionalProperties: false,
    },
  },
  {
    name: "log_feedback",
    description:
      "Records feedback or a complaint associated with an authorized student and logs the action without sending external emails or messages. " +
      "Call this when a teen, parent, or coach shares feedback or a complaint about a workshop, session, or the programme. " +
      "Required arguments: 'student_id', 'text' (exact feedback text, preserved verbatim). " +
      "Permissions: caller must be authorized for the student. " +
      "Errors: 'forbidden' if unauthorized; 'invalid_request' if student_id or text is missing or blank.",
    parameters: {
      type: "object",
      properties: {
        student_id: {
          type: "string",
          description: "The ID of the student the feedback relates to (e.g., 'ST010').",
        },
        text: {
          type: "string",
          description: "The verbatim feedback or complaint text to store.",
        },
      },
      required: ["student_id", "text"],
      additionalProperties: false,
    },
  },
];

export interface ToolsRouterDeps {
  dataService: DataService;
  studentService: StudentService;
  roadmapService: RoadmapService;
  sessionService: SessionService;
  progressService: ProgressService;
  faqService: FaqService;
  actionService: ActionService;
}

export function createToolsRouter(deps: ToolsRouterDeps): Router {
  const router = Router();

  router.get("/tools", (_req, res) => {
    res.json(successResponse({ tools: TOOL_DEFINITIONS }));
  });

  router.post("/reset", (_req, res) => {
    deps.dataService.reset();
    res.json(successResponse({ reset: true }));
  });

  router.post("/tools/:tool_name", (req, res) => {
    const rawToolName = req.params["tool_name"];
    const toolName = Array.isArray(rawToolName) ? rawToolName[0] : rawToolName;

    if (!toolName) {
      throw new AppError("not_found", "Tool name is required.");
    }

    const { caller_id, role, args } = parseToolRequestBody(req.body);

    switch (toolName) {
      case "list_students": {
        const result = deps.studentService.listStudents(caller_id, role, args);
        res.json(successResponse(result));
        return;
      }
      case "get_roadmap": {
        const result = deps.roadmapService.getRoadmap(caller_id, role, args);
        res.json(successResponse(result));
        return;
      }
      case "list_sessions": {
        const result = deps.sessionService.listSessions(caller_id, role, args);
        res.json(successResponse(result));
        return;
      }
      case "get_progress": {
        const result = deps.progressService.getProgress(caller_id, role, args);
        res.json(successResponse(result));
        return;
      }
      case "search_faqs": {
        const result = deps.faqService.searchFaqs(caller_id, role, args);
        res.json(successResponse(result));
        return;
      }
      case "reschedule_session": {
        const result = deps.actionService.rescheduleSession(
          caller_id,
          role,
          args
        );
        res.json(successResponse(result));
        return;
      }
      case "escalate_to_coach": {
        const result = deps.actionService.escalateToCoach(
          caller_id,
          role,
          args
        );
        res.json(successResponse(result));
        return;
      }
      case "log_feedback": {
        const result = deps.actionService.logFeedback(caller_id, role, args);
        res.json(successResponse(result));
        return;
      }
      default:
        throw new AppError("not_found", `Unknown tool '${toolName}'.`);
    }
  });

  return router;
}
