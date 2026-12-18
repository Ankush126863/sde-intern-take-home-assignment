import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { DataService } from "../src/data/data.service.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "alcovia-auth-test-"));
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

describe("Authorization and privacy enforcement", () => {
  it("allows a teen to access their own roadmap", async () => {
    const res = await request(app)
      .post("/tools/get_roadmap")
      .send({
        caller_id: "ST001",
        role: "teen",
        args: { student_id: "ST001" },
      })
      .expect(200);

    expect(res.body.ok).toBe(true);
    expect(res.body.data.student_id).toBe("ST001");
  });

  it("blocks a teen from accessing another student's roadmap, sessions, or progress", async () => {
    for (const [tool, args] of [
      ["get_roadmap", { student_id: "ST002" }],
      ["list_sessions", { student_id: "ST002" }],
      ["get_progress", { student_id: "ST002" }],
    ] as const) {
      const res = await request(app)
        .post(`/tools/${tool}`)
        .send({ caller_id: "ST001", role: "teen", args })
        .expect(403);

      expect(res.body).toEqual({
        ok: false,
        error: { code: "forbidden", message: expect.any(String) },
      });
    }
  });

  it("allows a parent to access their linked child and blocks unrelated students", async () => {
    const allowed = await request(app)
      .post("/tools/get_roadmap")
      .send({
        caller_id: "P001",
        role: "parent",
        args: { student_id: "ST001" },
      })
      .expect(200);
    expect(allowed.body.ok).toBe(true);
    expect(allowed.body.data.student_id).toBe("ST001");

    const denied = await request(app)
      .post("/tools/get_roadmap")
      .send({
        caller_id: "P001",
        role: "parent",
        args: { student_id: "ST002" },
      })
      .expect(403);
    expect(denied.body.ok).toBe(false);
    expect(denied.body.error.code).toBe("forbidden");
  });

  it("handles a parent with multiple children (P004 -> ST005, ST006)", async () => {
    const listRes = await request(app)
      .post("/tools/list_students")
      .send({ caller_id: "P004", role: "parent", args: {} })
      .expect(200);

    const ids = listRes.body.data.students.map(
      (s: { student_id: string }) => s.student_id
    );
    expect(ids).toEqual(["ST005", "ST006"]);

    await request(app)
      .post("/tools/list_sessions")
      .send({ caller_id: "P004", role: "parent", args: { student_id: "ST005" } })
      .expect(200);

    await request(app)
      .post("/tools/list_sessions")
      .send({ caller_id: "P004", role: "parent", args: { student_id: "ST006" } })
      .expect(200);

    await request(app)
      .post("/tools/list_sessions")
      .send({ caller_id: "P004", role: "parent", args: { student_id: "ST007" } })
      .expect(403);
  });

  it("handles a student with multiple parents (ST008 -> P006 and P007)", async () => {
    for (const parentId of ["P006", "P007"]) {
      const res = await request(app)
        .post("/tools/get_progress")
        .send({
          caller_id: parentId,
          role: "parent",
          args: { student_id: "ST008" },
        })
        .expect(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.data.entries.length).toBeGreaterThan(0);
    }

    await request(app)
      .post("/tools/get_progress")
      .send({
        caller_id: "P008",
        role: "parent",
        args: { student_id: "ST008" },
      })
      .expect(403);
  });

  it("allows a coach to access assigned students and blocks unassigned students", async () => {
    const allowed = await request(app)
      .post("/tools/get_roadmap")
      .send({
        caller_id: "C01",
        role: "coach",
        args: { student_id: "ST001" },
      })
      .expect(200);
    expect(allowed.body.data.student_id).toBe("ST001");

    const denied = await request(app)
      .post("/tools/get_roadmap")
      .send({
        caller_id: "C01",
        role: "coach",
        args: { student_id: "ST003" },
      })
      .expect(403);
    expect(denied.body.error.code).toBe("forbidden");
  });

  it("rejects invalid caller IDs and role impersonation attempts", async () => {
    const impersonations = [
      { caller_id: "P001", role: "teen", args: { student_id: "ST001" } },
      { caller_id: "P001", role: "coach", args: { student_id: "ST001" } },
      { caller_id: "ST001", role: "parent", args: { student_id: "ST001" } },
      { caller_id: "ST001", role: "coach", args: { student_id: "ST001" } },
      { caller_id: "C01", role: "parent", args: { student_id: "ST001" } },
      { caller_id: "C01", role: "teen", args: { student_id: "ST001" } },
      { caller_id: "P999", role: "parent", args: { student_id: "ST001" } },
      { caller_id: "ST999", role: "teen", args: { student_id: "ST999" } },
    ];

    for (const payload of impersonations) {
      const res = await request(app)
        .post("/tools/get_roadmap")
        .send(payload)
        .expect(403);
      expect(res.body.ok).toBe(false);
      expect(res.body.error.code).toBe("forbidden");
    }
  });

  it("does not leak whether a non-existent student_id exists", async () => {
    const res = await request(app)
      .post("/tools/get_roadmap")
      .send({
        caller_id: "ST001",
        role: "teen",
        args: { student_id: "ST999" },
      })
      .expect(403);
    expect(res.body.error.code).toBe("forbidden");
  });

  it("blocks unauthorized action tool attempts and leaves actions_log empty", async () => {
    await request(app)
      .post("/tools/reschedule_session")
      .send({
        caller_id: "P001",
        role: "parent",
        args: {
          session_id: "S005",
          new_datetime: "2026-12-28T17:30:00+05:30",
        },
      })
      .expect(403);

    await request(app)
      .post("/tools/escalate_to_coach")
      .send({
        caller_id: "P001",
        role: "parent",
        args: {
          student_id: "ST009",
          reason: "mentor_change",
          summary: "Unauthorized escalation attempt.",
        },
      })
      .expect(403);

    await request(app)
      .post("/tools/log_feedback")
      .send({
        caller_id: "ST001",
        role: "teen",
        args: {
          student_id: "ST010",
          text: "Unauthorized feedback attempt.",
        },
      })
      .expect(403);

    expect(dataService.getActionLogs()).toEqual([]);
  });
});
