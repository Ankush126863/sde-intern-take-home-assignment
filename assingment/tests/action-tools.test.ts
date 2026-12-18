import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { DataService } from "../src/data/data.service.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "alcovia-action-test-"));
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

describe("Action tools and sequential persistence", () => {
  it("reschedules a session, reflects the update in list_sessions, and persists to actions_log.jsonl", async () => {
    const res = await request(app)
      .post("/tools/reschedule_session")
      .send({
        caller_id: "P014",
        role: "parent",
        args: {
          session_id: "S005",
          new_datetime: "2026-12-28T17:30:00+05:30",
        },
      })
      .expect(200);

    expect(res.body).toEqual({
      ok: true,
      data: {
        session: {
          session_id: "S005",
          student_id: "ST014",
          type: "mentor_1on1",
          mentor_name: "Nikhil Desai",
          start: "2026-12-28T17:30:00+05:30",
          duration_min: 45,
          status: "scheduled",
          summary: null,
        },
      },
    });

    const listRes = await request(app)
      .post("/tools/list_sessions")
      .send({
        caller_id: "P014",
        role: "parent",
        args: { student_id: "ST014", status: "upcoming" },
      })
      .expect(200);

    const updated = listRes.body.data.sessions.find(
      (s: { session_id: string }) => s.session_id === "S005"
    );
    expect(updated.start).toBe("2026-12-28T17:30:00+05:30");

    const logs = dataService.getActionLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0]?.tool).toBe("reschedule_session");
    expect(logs[0]?.student_id).toBe("ST014");
  });

  it("rejects ineligible sessions, invalid/past datetimes, winter break, ambiguity, and conflicts without logging", async () => {
    // Completed session S010
    await request(app)
      .post("/tools/reschedule_session")
      .send({
        caller_id: "ST003",
        role: "teen",
        args: {
          session_id: "S010",
          new_datetime: "2026-12-28T17:30:00+05:30",
        },
      })
      .expect(400);

    // Cancelled session S009
    await request(app)
      .post("/tools/reschedule_session")
      .send({
        caller_id: "ST004",
        role: "teen",
        args: {
          session_id: "S009",
          new_datetime: "2026-12-28T17:30:00+05:30",
        },
      })
      .expect(400);

    // Past session with status "scheduled" (S006 on 2026-12-15)
    await request(app)
      .post("/tools/reschedule_session")
      .send({
        caller_id: "ST002",
        role: "teen",
        args: {
          session_id: "S006",
          new_datetime: "2026-12-28T17:30:00+05:30",
        },
      })
      .expect(400);

    // Less than 12 hours notice (S007 is 2026-12-21T06:00:00Z = 11:30 IST, only 1.5h from now)
    const shortNotice = await request(app)
      .post("/tools/reschedule_session")
      .send({
        caller_id: "ST007",
        role: "teen",
        args: {
          session_id: "S007",
          new_datetime: "2026-12-28T17:30:00+05:30",
        },
      })
      .expect(400);
    expect(shortNotice.body.error.code).toBe("invalid_request");

    // Past new_datetime
    await request(app)
      .post("/tools/reschedule_session")
      .send({
        caller_id: "ST001",
        role: "teen",
        args: {
          session_id: "S001",
          new_datetime: "2026-12-20T17:30:00+05:30",
        },
      })
      .expect(400);

    // Invalid new_datetime
    await request(app)
      .post("/tools/reschedule_session")
      .send({
        caller_id: "ST001",
        role: "teen",
        args: {
          session_id: "S001",
          new_datetime: "2026-02-30T17:30:00+05:30",
        },
      })
      .expect(400);

    // Ambiguous date-only new_datetime -> needs_clarification
    const ambiguous = await request(app)
      .post("/tools/reschedule_session")
      .send({
        caller_id: "ST001",
        role: "teen",
        args: { session_id: "S001", new_datetime: "2026-12-28" },
      })
      .expect(400);
    expect(ambiguous.body.error.code).toBe("needs_clarification");

    // Winter break (Dec 30 - Jan 3) -> invalid_request
    await request(app)
      .post("/tools/reschedule_session")
      .send({
        caller_id: "ST001",
        role: "teen",
        args: {
          session_id: "S001",
          new_datetime: "2026-12-31T17:00:00+05:30",
        },
      })
      .expect(400);

    // Student scheduling conflict: ST014 already has S067 at 2026-12-26T18:00:00+05:30 (45m)
    await request(app)
      .post("/tools/reschedule_session")
      .send({
        caller_id: "P014",
        role: "parent",
        args: {
          session_id: "S005",
          new_datetime: "2026-12-26T18:15:00+05:30",
        },
      })
      .expect(400);

    // Mentor scheduling conflict: S005's mentor M05 already has S040 at 2026-12-29T18:00:00+05:30
    await request(app)
      .post("/tools/reschedule_session")
      .send({
        caller_id: "P014",
        role: "parent",
        args: {
          session_id: "S005",
          new_datetime: "2026-12-29T18:00:00+05:30",
        },
      })
      .expect(400);

    // None of the failed attempts should be logged
    expect(dataService.getActionLogs()).toEqual([]);
  });

  it("enforces the monthly limit of 3 reschedules per student (FAQ F017)", async () => {
    for (const newDatetime of [
      "2026-12-23T15:00:00+05:30",
      "2026-12-24T15:00:00+05:30",
      "2026-12-25T15:00:00+05:30",
    ]) {
      await request(app)
        .post("/tools/reschedule_session")
        .send({
          caller_id: "ST001",
          role: "teen",
          args: { session_id: "S001", new_datetime: newDatetime },
        })
        .expect(200);
    }

    const fourth = await request(app)
      .post("/tools/reschedule_session")
      .send({
        caller_id: "ST001",
        role: "teen",
        args: {
          session_id: "S001",
          new_datetime: "2026-12-26T15:00:00+05:30",
        },
      })
      .expect(400);
    expect(fourth.body.error.code).toBe("invalid_request");
    expect(dataService.getActionLogs()).toHaveLength(3);
  });

  it("creates a coach escalation, stores it, and appends to actions_log.jsonl", async () => {
    const res = await request(app)
      .post("/tools/escalate_to_coach")
      .send({
        caller_id: "P009",
        role: "parent",
        args: {
          student_id: "ST009",
          reason: "mentor_change",
          summary:
            "Parent asked to change Vivaan's mentor because the current session timings clash with his football practice.",
        },
      })
      .expect(200);

    expect(res.body).toEqual({
      ok: true,
      data: {
        task: {
          task_id: "T-0001",
          student_id: "ST009",
          coach_id: "C02",
          reason: "mentor_change",
        },
      },
    });

    const escalations = dataService.getEscalations();
    expect(escalations).toHaveLength(1);
    expect(escalations[0]?.task_id).toBe("T-0001");
    expect(escalations[0]?.coach_id).toBe("C02");

    const logs = dataService.getActionLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0]?.tool).toBe("escalate_to_coach");
  });

  it("logs feedback verbatim, rejects blank feedback, and appends to actions_log.jsonl", async () => {
    const verbatimText =
      "The last workshop was too fast. I could not finish the exercise.";
    const res = await request(app)
      .post("/tools/log_feedback")
      .send({
        caller_id: "ST010",
        role: "teen",
        args: { student_id: "ST010", text: verbatimText },
      })
      .expect(200);

    expect(res.body).toEqual({
      ok: true,
      data: {
        feedback: {
          feedback_id: "FB-0001",
          student_id: "ST010",
        },
      },
    });

    expect(dataService.getFeedback()[0]?.text).toBe(verbatimText);
    expect(dataService.getActionLogs()).toHaveLength(1);

    await request(app)
      .post("/tools/log_feedback")
      .send({
        caller_id: "ST010",
        role: "teen",
        args: { student_id: "ST010", text: "   " },
      })
      .expect(400);

    expect(dataService.getActionLogs()).toHaveLength(1);
  });

  it("restores original data and clears actions_log.jsonl on POST /reset", async () => {
    await request(app)
      .post("/tools/reschedule_session")
      .send({
        caller_id: "P014",
        role: "parent",
        args: {
          session_id: "S005",
          new_datetime: "2026-12-28T17:30:00+05:30",
        },
      })
      .expect(200);

    await request(app)
      .post("/tools/escalate_to_coach")
      .send({
        caller_id: "P009",
        role: "parent",
        args: {
          student_id: "ST009",
          reason: "mentor_change",
          summary: "Requesting mentor change.",
        },
      })
      .expect(200);

    await request(app)
      .post("/tools/log_feedback")
      .send({
        caller_id: "ST010",
        role: "teen",
        args: { student_id: "ST010", text: "Great session!" },
      })
      .expect(200);

    expect(dataService.getActionLogs()).toHaveLength(3);

    await request(app).post("/reset").expect(200);

    expect(dataService.getActionLogs()).toEqual([]);
    expect(dataService.getEscalations()).toEqual([]);
    expect(dataService.getFeedback()).toEqual([]);

    const sessionsAfterReset = await request(app)
      .post("/tools/list_sessions")
      .send({
        caller_id: "P014",
        role: "parent",
        args: { student_id: "ST014", status: "upcoming" },
      })
      .expect(200);
    const s005 = sessionsAfterReset.body.data.sessions.find(
      (s: { session_id: string }) => s.session_id === "S005"
    );
    expect(s005.start).toBe("2026-12-29T16:30:00+05:30");
  });
});
