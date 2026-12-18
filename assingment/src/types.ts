export type Role = "teen" | "parent" | "coach";

export type ErrorCode =
  | "forbidden"
  | "not_found"
  | "invalid_request"
  | "needs_clarification";

export interface StudentRecord {
  student_id: string;
  name: string;
  grade: number;
  coach_id: string;
  parent_ids: string[];
  status: string;
  joined_on: string;
  phone: string;
}

export interface StudentSummary {
  student_id: string;
  name: string;
  grade: number;
  coach_id: string;
  status: string;
}

export interface ParentRecord {
  parent_id: string;
  name: string;
  student_ids: string[];
  phone: string;
  email: string;
}

export interface CoachRecord {
  coach_id: string;
  name: string;
  email: string;
  student_ids: string[];
}

export interface Milestone {
  milestone_id: string;
  title: string;
  status: string;
  due_date: string;
}

export interface Goal {
  goal_id: string;
  title: string;
  milestones: Milestone[];
}

export interface RoadmapRecord {
  student_id: string;
  updated_at: string;
  goals: Goal[];
}

export interface SessionRecord {
  session_id: string;
  student_id: string;
  mentor_id: string;
  mentor_name: string;
  type: string;
  start: string;
  duration_min: number;
  status: string;
  internal_note: string | null;
  summary_for_family: string | null;
}

export interface SessionPublic {
  session_id: string;
  student_id: string;
  type: string;
  mentor_name: string;
  start: string;
  duration_min: number;
  status: string;
  summary: string | null;
}

export interface ProgressLogRecord {
  log_id: string;
  student_id: string;
  date: string;
  text: string;
  logged_by: string;
}

export interface ProgressLogPublic {
  log_id: string;
  student_id: string;
  date: string;
  text: string;
}

export interface FaqRecord {
  faq_id: string;
  question: string;
  answer: string;
  category: string;
  updated_at: string;
  audience: "all" | "internal";
}

export interface FaqPublic {
  faq_id: string;
  question: string;
  answer: string;
  updated_at: string;
}

export interface MetaRecord {
  now: string;
  timezone: string;
  note: string;
}

export interface EscalationRecord {
  task_id: string;
  student_id: string;
  coach_id: string;
  caller_id: string;
  role: Role;
  reason: string;
  summary: string;
  created_at: string;
}

export interface FeedbackRecord {
  feedback_id: string;
  student_id: string;
  caller_id: string;
  role: Role;
  text: string;
  created_at: string;
}

export interface ActionLogEntry {
  timestamp: string;
  tool: "reschedule_session" | "escalate_to_coach" | "log_feedback";
  caller_id: string;
  role: Role;
  student_id: string;
  details: Record<string, unknown>;
}

export interface ToolRequestBody {
  caller_id: string;
  role: Role;
  args: Record<string, unknown>;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}
