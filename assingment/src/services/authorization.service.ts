import type { DataService } from "../data/data.service.js";
import type { Role, StudentRecord } from "../types.js";
import { AppError } from "../utils/response.utils.js";

export class AuthorizationService {
  constructor(private readonly dataService: DataService) {}

  /**
   * Verifies that callerId exists and belongs to the claimed role.
   * Throws AppError("forbidden") if unknown or mismatched role.
   */
  public verifyCaller(callerId: string, role: Role): void {
    switch (role) {
      case "teen": {
        const exists = this.dataService
          .getStudents()
          .some((s) => s.student_id === callerId);
        if (!exists) {
          throw new AppError(
            "forbidden",
            "Caller identity could not be verified for role 'teen'."
          );
        }
        return;
      }
      case "parent": {
        const exists = this.dataService
          .getParents()
          .some((p) => p.parent_id === callerId);
        if (!exists) {
          throw new AppError(
            "forbidden",
            "Caller identity could not be verified for role 'parent'."
          );
        }
        return;
      }
      case "coach": {
        const exists = this.dataService
          .getCoaches()
          .some((c) => c.coach_id === callerId);
        if (!exists) {
          throw new AppError(
            "forbidden",
            "Caller identity could not be verified for role 'coach'."
          );
        }
        return;
      }
    }
  }

  /**
   * Pure predicate checking if callerId (with role) is authorized to access studentId.
   * Verifies both caller membership and symmetric relationship links.
   */
  public canAccessStudent(callerId: string, role: Role, studentId: string): boolean {
    const students = this.dataService.getStudents();
    const student = students.find((s) => s.student_id === studentId);
    if (!student) {
      return false;
    }

    switch (role) {
      case "teen": {
        return callerId === student.student_id;
      }
      case "parent": {
        const parent = this.dataService
          .getParents()
          .find((p) => p.parent_id === callerId);
        if (!parent) {
          return false;
        }
        return (
          parent.student_ids.includes(student.student_id) &&
          student.parent_ids.includes(parent.parent_id)
        );
      }
      case "coach": {
        const coach = this.dataService
          .getCoaches()
          .find((c) => c.coach_id === callerId);
        if (!coach) {
          return false;
        }
        return (
          coach.student_ids.includes(student.student_id) &&
          student.coach_id === coach.coach_id
        );
      }
    }
  }

  /**
   * Enforces caller verification and student access authorization, returning the authorized StudentRecord.
   * Never reveals whether an unauthorized student_id exists.
   */
  public authorizeStudentAccess(
    callerId: string,
    role: Role,
    studentId: string
  ): StudentRecord {
    this.verifyCaller(callerId, role);

    if (!this.canAccessStudent(callerId, role, studentId)) {
      throw new AppError(
        "forbidden",
        `Caller is not authorized to access student '${studentId}'.`
      );
    }

    const student = this.dataService
      .getStudents()
      .find((s) => s.student_id === studentId);
    if (!student) {
      throw new AppError("forbidden", "Caller is not authorized to access this student.");
    }
    return student;
  }

  /**
   * Returns all StudentRecords the verified caller is authorized to access.
   */
  public getAuthorizedStudents(callerId: string, role: Role): StudentRecord[] {
    this.verifyCaller(callerId, role);
    return this.dataService
      .getStudents()
      .filter((s) => this.canAccessStudent(callerId, role, s.student_id));
  }
}
