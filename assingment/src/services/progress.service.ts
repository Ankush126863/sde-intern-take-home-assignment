import type { DataService } from "../data/data.service.js";
import type { AuthorizationService } from "./authorization.service.js";
import type { ProgressLogPublic, Role } from "../types.js";
import {
  normalizeDatasetLogDate,
  parseStrictIsoDate,
} from "../utils/date.utils.js";
import { AppError } from "../utils/response.utils.js";
import {
  optionalString,
  requireNonEmptyString,
} from "../utils/validation.utils.js";

export class ProgressService {
  constructor(
    private readonly dataService: DataService,
    private readonly authService: AuthorizationService
  ) {}

  public getProgress(
    callerId: string,
    role: Role,
    args: Record<string, unknown>
  ): { entries: ProgressLogPublic[] } {
    const studentId = requireNonEmptyString(args["student_id"], "student_id");
    const rawFrom = optionalString(args["from"], "from");
    const rawTo = optionalString(args["to"], "to");

    const fromDate =
      rawFrom !== undefined ? parseStrictIsoDate(rawFrom, "from") : undefined;
    const toDate =
      rawTo !== undefined ? parseStrictIsoDate(rawTo, "to") : undefined;

    if (fromDate !== undefined && toDate !== undefined && fromDate > toDate) {
      throw new AppError(
        "invalid_request",
        "'from' date must not be after 'to' date."
      );
    }

    // Enforce authorization before reading progress logs
    const student = this.authService.authorizeStudentAccess(
      callerId,
      role,
      studentId
    );
    const canonicalStudentId = student.student_id.toUpperCase();

    const entries: ProgressLogPublic[] = [];
    for (const log of this.dataService.getProgressLogs()) {
      // Handle inconsistent casing in dataset (e.g. L010 has "st003")
      if (log.student_id.toUpperCase() !== canonicalStudentId) {
        continue;
      }

      const normalizedDate = normalizeDatasetLogDate(log.date);
      if (normalizedDate === null) {
        continue;
      }

      if (fromDate !== undefined && normalizedDate < fromDate) {
        continue;
      }
      if (toDate !== undefined && normalizedDate > toDate) {
        continue;
      }

      entries.push({
        log_id: log.log_id,
        student_id: student.student_id,
        date: normalizedDate,
        text: log.text,
      });
    }

    entries.sort((a, b) => a.date.localeCompare(b.date));

    return { entries };
  }
}
