import type { AuthorizationService } from "./authorization.service.js";
import type { Role, StudentSummary } from "../types.js";
import { AppError } from "../utils/response.utils.js";
import {
  normalizeWhitespaceAndLower,
  optionalString,
} from "../utils/validation.utils.js";

export class StudentService {
  constructor(private readonly authService: AuthorizationService) {}

  public listStudents(
    callerId: string,
    role: Role,
    args: Record<string, unknown>
  ): { students: StudentSummary[] } {
    const rawName = optionalString(args["name"], "name");
    if (rawName !== undefined && rawName.trim().length === 0) {
      throw new AppError(
        "invalid_request",
        "Name cannot be empty or contain only whitespace."
      );
    }

    // Authorization happens BEFORE any name filtering so unauthorized students are never exposed
    const authorized = this.authService.getAuthorizedStudents(callerId, role);

    const normalizedFilter =
      rawName !== undefined ? normalizeWhitespaceAndLower(rawName) : undefined;

    const filtered =
      normalizedFilter !== undefined
        ? authorized.filter((student) =>
            normalizeWhitespaceAndLower(student.name).includes(normalizedFilter)
          )
        : authorized;

    return {
      students: filtered.map((s) => ({
        student_id: s.student_id,
        name: s.name,
        grade: s.grade,
        coach_id: s.coach_id,
        status: s.status,
      })),
    };
  }
}
