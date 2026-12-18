import type { DataService } from "../data/data.service.js";
import type { AuthorizationService } from "./authorization.service.js";
import type { RoadmapRecord, Role } from "../types.js";
import { AppError } from "../utils/response.utils.js";
import { requireNonEmptyString } from "../utils/validation.utils.js";

export class RoadmapService {
  constructor(
    private readonly dataService: DataService,
    private readonly authService: AuthorizationService
  ) {}

  public getRoadmap(
    callerId: string,
    role: Role,
    args: Record<string, unknown>
  ): RoadmapRecord {
    const studentId = requireNonEmptyString(args["student_id"], "student_id");

    // Enforce authorization before looking up roadmap data
    this.authService.authorizeStudentAccess(callerId, role, studentId);

    const roadmap = this.dataService
      .getRoadmaps()
      .find((r) => r.student_id === studentId);

    if (!roadmap) {
      throw new AppError(
        "not_found",
        `No roadmap found for student '${studentId}'.`
      );
    }

    return {
      student_id: roadmap.student_id,
      updated_at: roadmap.updated_at,
      goals: roadmap.goals,
    };
  }
}
