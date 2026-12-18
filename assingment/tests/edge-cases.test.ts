import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { DataService } from "../src/data/data.service.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "alcovia-edge-test-"));
const dataService = new DataService({
  baselineDir: path.resolve(process.cwd(), "sde-intern-take-home", "data"),
  runtimeDir: path.join(tmpDir, "data"),
  actionsLogPath: path.join(tmpDir, "actions_log.jsonl"),
});
const { app } = createApp(dataService);

beforeEach(async () => {
  await request(app).post("/reset").expect(200);
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("Tool discovery, request validation, and edge cases", () => {
  it("GET /tools returns all eight tools with schemas and rich descriptions", async () => {
    const res = await request(app).get("/tools").expect(200);

    expect(res.body.ok).toBe(true);
    const tools = res.body.data.tools as Array<{
      name: string;
      description: string;
      parameters: { type: string; properties: Record<string, unknown>; required: string[] };
    }>;

    expect(tools).toHaveLength(8);
    expect(tools.map((t) => t.name)).toEqual([
      "list_students",
      "get_roadmap",
      "list_sessions",
      "get_progress",
      "search_faqs",
      "reschedule_session",
      "escalate_to_coach",
      "log_feedback",
    ]);

    for (const tool of tools) {
      expect(tool.description.length).toBeGreaterThan(80);
      expect(tool.parameters.type).toBe("object");
      expect(Array.isArray(tool.parameters.required)).toBe(true);
    }
  });

  it("rejects unknown tools and unknown routes with not_found", async () => {
    const unknownTool = await request(app)
      .post("/tools/nonexistent_tool")
      .send({ caller_id: "ST001", role: "teen", args: {} })
      .expect(404);
    expect(unknownTool.body).toEqual({
      ok: false,
      error: { code: "not_found", message: expect.any(String) },
    });

    const unknownRoute = await request(app).get("/unknown").expect(404);
    expect(unknownRoute.body.error.code).toBe("not_found");
  });

  it("rejects malformed JSON, unknown roles, missing fields, and invalid enums without stack traces", async () => {
    const malformed = await request(app)
      .post("/tools/list_students")
      .set("Content-Type", "application/json")
      .send("{bad json")
      .expect(400);
    expect(malformed.body.ok).toBe(false);
    expect(malformed.body.error.code).toBe("invalid_request");
    expect(JSON.stringify(malformed.body)).not.toContain("SyntaxError");

    const badRole = await request(app)
      .post("/tools/list_students")
      .send({ caller_id: "ST001", role: "admin", args: {} })
      .expect(400);
    expect(badRole.body.error.code).toBe("invalid_request");

    const missingCaller = await request(app)
      .post("/tools/list_students")
      .send({ role: "teen", args: {} })
      .expect(400);
    expect(missingCaller.body.error.code).toBe("invalid_request");

    const badArgsType = await request(app)
      .post("/tools/list_students")
      .send({ caller_id: "ST001", role: "teen", args: ["ST001"] })
      .expect(400);
    expect(badArgsType.body.error.code).toBe("invalid_request");

    const badSessionStatus = await request(app)
      .post("/tools/list_sessions")
      .send({
        caller_id: "ST001",
        role: "teen",
        args: { student_id: "ST001", status: "completed" },
      })
      .expect(400);
    expect(badSessionStatus.body.error.code).toBe("invalid_request");

    const missingEscalationSummary = await request(app)
      .post("/tools/escalate_to_coach")
      .send({
        caller_id: "P009",
        role: "parent",
        args: { student_id: "ST009", reason: "mentor_change", summary: "  " },
      })
      .expect(400);
    expect(missingEscalationSummary.body.error.code).toBe("invalid_request");
  });

  it("handles missing session_id in reschedule_session with not_found", async () => {
    const res = await request(app)
      .post("/tools/reschedule_session")
      .send({
        caller_id: "ST001",
        role: "teen",
        args: {
          session_id: "S999",
          new_datetime: "2026-12-28T17:30:00+05:30",
        },
      })
      .expect(404);
    expect(res.body.error.code).toBe("not_found");
  });
});
