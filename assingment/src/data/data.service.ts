import fs from "node:fs";
import path from "node:path";
import type {
  ActionLogEntry,
  CoachRecord,
  EscalationRecord,
  FaqRecord,
  FeedbackRecord,
  MetaRecord,
  ParentRecord,
  ProgressLogRecord,
  RoadmapRecord,
  SessionRecord,
  StudentRecord,
} from "../types.js";

const BASELINE_FILES = [
  "students.json",
  "parents.json",
  "coaches.json",
  "roadmaps.json",
  "sessions.json",
  "progress_logs.json",
  "faqs.json",
  "meta.json",
  "sample_calls.json",
] as const;

export interface DataPaths {
  baselineDir: string;
  runtimeDir: string;
  actionsLogPath: string;
}

export class DataService {
  private readonly baselineDir: string;
  private readonly runtimeDir: string;
  private readonly actionsLogPath: string;

  constructor(paths?: Partial<DataPaths>) {
    const cwd = process.cwd();
    this.baselineDir =
      paths?.baselineDir ?? path.resolve(cwd, "sde-intern-take-home", "data");
    this.runtimeDir = paths?.runtimeDir ?? path.resolve(cwd, "data");
    this.actionsLogPath =
      paths?.actionsLogPath ?? path.resolve(cwd, "actions_log.jsonl");

    this.ensureInitialized();
  }

  public ensureInitialized(): void {
    if (!fs.existsSync(this.baselineDir)) {
      throw new Error(`Baseline data directory not found: ${this.baselineDir}`);
    }

    fs.mkdirSync(this.runtimeDir, { recursive: true });

    for (const file of BASELINE_FILES) {
      const targetPath = path.join(this.runtimeDir, file);
      if (!fs.existsSync(targetPath)) {
        const sourcePath = path.join(this.baselineDir, file);
        const content = fs.readFileSync(sourcePath, "utf8");
        this.writeTextAtomic(targetPath, content);
      }
    }

    const escalationsPath = path.join(this.runtimeDir, "escalations.json");
    if (!fs.existsSync(escalationsPath)) {
      this.writeJsonAtomic(escalationsPath, []);
    }

    const feedbackPath = path.join(this.runtimeDir, "feedback.json");
    if (!fs.existsSync(feedbackPath)) {
      this.writeJsonAtomic(feedbackPath, []);
    }

    if (!fs.existsSync(this.actionsLogPath)) {
      fs.mkdirSync(path.dirname(this.actionsLogPath), { recursive: true });
      this.writeTextAtomic(this.actionsLogPath, "");
    }
  }

  public reset(): void {
    fs.mkdirSync(this.runtimeDir, { recursive: true });

    for (const file of BASELINE_FILES) {
      const sourcePath = path.join(this.baselineDir, file);
      const targetPath = path.join(this.runtimeDir, file);
      const content = fs.readFileSync(sourcePath, "utf8");
      this.writeTextAtomic(targetPath, content);
    }

    this.writeJsonAtomic(path.join(this.runtimeDir, "escalations.json"), []);
    this.writeJsonAtomic(path.join(this.runtimeDir, "feedback.json"), []);
    this.writeTextAtomic(this.actionsLogPath, "");
  }

  public getMeta(): MetaRecord {
    return this.readJson<MetaRecord>("meta.json");
  }

  public getStudents(): StudentRecord[] {
    return this.readJson<StudentRecord[]>("students.json");
  }

  public getParents(): ParentRecord[] {
    return this.readJson<ParentRecord[]>("parents.json");
  }

  public getCoaches(): CoachRecord[] {
    return this.readJson<CoachRecord[]>("coaches.json");
  }

  public getRoadmaps(): RoadmapRecord[] {
    return this.readJson<RoadmapRecord[]>("roadmaps.json");
  }

  public getSessions(): SessionRecord[] {
    const raw = this.readJson<SessionRecord[]>("sessions.json");
    // Deduplicate exact duplicate rows in baseline dataset (e.g. S057 appears twice)
    const seen = new Set<string>();
    const deduped: SessionRecord[] = [];
    for (const session of raw) {
      if (!seen.has(session.session_id)) {
        seen.add(session.session_id);
        deduped.push(session);
      }
    }
    return deduped;
  }

  public saveSessions(sessions: SessionRecord[]): void {
    this.writeJsonAtomic(path.join(this.runtimeDir, "sessions.json"), sessions);
  }

  public getProgressLogs(): ProgressLogRecord[] {
    return this.readJson<ProgressLogRecord[]>("progress_logs.json");
  }

  public getFaqs(): FaqRecord[] {
    return this.readJson<FaqRecord[]>("faqs.json");
  }

  public getEscalations(): EscalationRecord[] {
    return this.readJson<EscalationRecord[]>("escalations.json");
  }

  public saveEscalations(escalations: EscalationRecord[]): void {
    this.writeJsonAtomic(
      path.join(this.runtimeDir, "escalations.json"),
      escalations
    );
  }

  public getFeedback(): FeedbackRecord[] {
    return this.readJson<FeedbackRecord[]>("feedback.json");
  }

  public saveFeedback(feedback: FeedbackRecord[]): void {
    this.writeJsonAtomic(path.join(this.runtimeDir, "feedback.json"), feedback);
  }

  public getActionLogs(): ActionLogEntry[] {
    if (!fs.existsSync(this.actionsLogPath)) {
      return [];
    }
    const content = fs.readFileSync(this.actionsLogPath, "utf8");
    const lines = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    return lines.map((line) => JSON.parse(line) as ActionLogEntry);
  }

  public appendActionLog(entry: ActionLogEntry): void {
    fs.appendFileSync(this.actionsLogPath, `${JSON.stringify(entry)}\n`, "utf8");
  }

  private readJson<T>(filename: string): T {
    const filePath = path.join(this.runtimeDir, filename);
    const content = fs.readFileSync(filePath, "utf8");
    return JSON.parse(content) as T;
  }

  private writeJsonAtomic(filePath: string, data: unknown): void {
    this.writeTextAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
  }

  private writeTextAtomic(filePath: string, content: string): void {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    fs.writeFileSync(tmpPath, content, "utf8");
    fs.renameSync(tmpPath, filePath);
  }
}
