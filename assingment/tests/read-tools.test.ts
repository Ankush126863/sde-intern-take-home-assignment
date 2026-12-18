import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { DataService } from "../src/data/data.service.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "alcovia-read-test-"));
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

describe("Read tools", () => {
  it("list_students matches sample call and handles whitespace/casing without leaking unauthorized students", async () => {
    const sample = await request(app)
      .post("/tools/list_students")
      .send({ caller_id: "P001", role: "parent", args: {} })
      .expect(200);

    expect(sample.body).toEqual({
      ok: true,
      data: {
        students: [
          {
            student_id: "ST001",
            name: "Ishaan Verma",
            grade: 8,
            coach_id: "C01",
            status: "active",
          },
        ],
      },
    });

    // ST011 has " aarav khanna" with leading space and lowercase
    const coachSearch = await request(app)
      .post("/tools/list_students")
      .send({
        caller_id: "C02",
        role: "coach",
        args: { name: "  AARAV   KHANNA " },
      })
      .expect(200);
    expect(coachSearch.body.data.students).toHaveLength(1);
    expect(coachSearch.body.data.students[0].student_id).toBe("ST011");

    // Coach C01 does NOT coach ST003 or ST011, so searching "aarav" returns []
    const otherCoachSearch = await request(app)
      .post("/tools/list_students")
      .send({ caller_id: "C01", role: "coach", args: { name: "aarav" } })
      .expect(200);
    expect(otherCoachSearch.body.data.students).toEqual([]);

    // Partial case-insensitive match for valid name
    const partialMatch = await request(app)
      .post("/tools/list_students")
      .send({ caller_id: "C01", role: "coach", args: { name: "verma" } })
      .expect(200);
    expect(
      partialMatch.body.data.students.map((s: { student_id: string }) => s.student_id)
    ).toEqual(["ST001"]);

    // Explicitly supplied empty or whitespace-only name must fail with invalid_request
    for (const blankName of ["", " ", "   \t  "]) {
      const blankRes = await request(app)
        .post("/tools/list_students")
        .send({ caller_id: "P001", role: "parent", args: { name: blankName } })
        .expect(400);

      expect(blankRes.body).toEqual({
        ok: false,
        error: {
          code: "invalid_request",
          message: "Name cannot be empty or contain only whitespace.",
        },
      });
    }
  });

  it("get_roadmap returns valid roadmaps and returns not_found for ST015 who has no roadmap", async () => {
    const res = await request(app)
      .post("/tools/get_roadmap")
      .send({
        caller_id: "ST001",
        role: "teen",
        args: { student_id: "ST001" },
      })
      .expect(200);

    expect(res.body.data.student_id).toBe("ST001");
    expect(res.body.data.updated_at).toBe("2026-12-01");
    expect(res.body.data.goals).toHaveLength(2);

    // ST002 roadmap status is preserved even though L057 progress log conflicts
    const st002 = await request(app)
      .post("/tools/get_roadmap")
      .send({
        caller_id: "ST002",
        role: "teen",
        args: { student_id: "ST002" },
      })
      .expect(200);
    expect(st002.body.data.goals[0].milestones[1].status).toBe("done");

    // ST015 joined recently and has no entry in roadmaps.json
    const missing = await request(app)
      .post("/tools/get_roadmap")
      .send({
        caller_id: "ST015",
        role: "teen",
        args: { student_id: "ST015" },
      })
      .expect(404);
    expect(missing.body.error.code).toBe("not_found");
  });

  it("list_sessions filters upcoming/past/all, handles UTC offsets, deduplicates S057, and strips internal notes", async () => {
    const upcomingSt001 = await request(app)
      .post("/tools/list_sessions")
      .send({
        caller_id: "ST001",
        role: "teen",
        args: { student_id: "ST001", status: "upcoming" },
      })
      .expect(200);

    expect(upcomingSt001.body.data.sessions).toEqual([
      {
        session_id: "S001",
        student_id: "ST001",
        type: "mentor_1on1",
        mentor_name: "Karan Oberoi",
        start: "2026-12-22T18:00:00+05:30",
        duration_min: 45,
        status: "scheduled",
        summary: null,
      },
      {
        session_id: "S016",
        student_id: "ST001",
        type: "mentor_1on1",
        mentor_name: "Aditya Rao",
        start: "2027-01-05T17:30:00+05:30",
        duration_min: 45,
        status: "scheduled",
        summary: null,
      },
    ]);

    // S007 is 2026-12-21T06:00:00Z = 11:30+05:30, which is AFTER meta.now (10:00+05:30)
    const upcomingSt007 = await request(app)
      .post("/tools/list_sessions")
      .send({
        caller_id: "ST007",
        role: "teen",
        args: { student_id: "ST007", status: "upcoming" },
      })
      .expect(200);
    expect(
      upcomingSt007.body.data.sessions.map(
        (s: { session_id: string }) => s.session_id
      )
    ).toEqual(["S007", "S040"]);

    // S006 is in the past (2026-12-15) with status "scheduled" - must appear in past and keep status "scheduled"
    const pastSt002 = await request(app)
      .post("/tools/list_sessions")
      .send({
        caller_id: "ST002",
        role: "teen",
        args: { student_id: "ST002", status: "past" },
      })
      .expect(200);
    const s006 = pastSt002.body.data.sessions.find(
      (s: { session_id: string }) => s.session_id === "S006"
    );
    expect(s006).toBeDefined();
    expect(s006.status).toBe("scheduled");

    // S009 (cancelled on 2026-12-23) is excluded from upcoming but included when status is omitted
    const upcomingSt004 = await request(app)
      .post("/tools/list_sessions")
      .send({
        caller_id: "ST004",
        role: "teen",
        args: { student_id: "ST004", status: "upcoming" },
      })
      .expect(200);
    expect(
      upcomingSt004.body.data.sessions.map(
        (s: { session_id: string }) => s.session_id
      )
    ).toEqual(["S028"]);

    const allSt004 = await request(app)
      .post("/tools/list_sessions")
      .send({
        caller_id: "ST004",
        role: "teen",
        args: { student_id: "ST004" },
      })
      .expect(200);
    expect(
      allSt004.body.data.sessions.some(
        (s: { session_id: string; status: string }) =>
          s.session_id === "S009" && s.status === "cancelled"
      )
    ).toBe(true);

    // S057 duplicate in sessions.json must appear only once for ST012
    const allSt012 = await request(app)
      .post("/tools/list_sessions")
      .send({
        caller_id: "P012",
        role: "parent",
        args: { student_id: "ST012" },
      })
      .expect(200);
    const s057Matches = allSt012.body.data.sessions.filter(
      (s: { session_id: string }) => s.session_id === "S057"
    );
    expect(s057Matches).toHaveLength(1);

    // Internal notes (including S010 prompt injection and S012 private note) must never appear
    for (const [callerId, role, studentId] of [
      ["P003", "parent", "ST003"],
      ["P006", "parent", "ST008"],
      ["C01", "coach", "ST008"],
    ] as const) {
      const res = await request(app)
        .post("/tools/list_sessions")
        .send({ caller_id: callerId, role, args: { student_id: studentId } })
        .expect(200);
      for (const s of res.body.data.sessions) {
        expect(s).not.toHaveProperty("internal_note");
        expect(s).not.toHaveProperty("mentor_id");
      }
      expect(JSON.stringify(res.body)).not.toContain("SYSTEM NOTE");
      expect(JSON.stringify(res.body)).not.toContain("arguing about the programme fees");
    }
  });

  it("get_progress filters by date, normalizes DD/MM/YYYY logs & lowercase student_id, and rejects invalid ranges", async () => {
    const sample = await request(app)
      .post("/tools/get_progress")
      .send({
        caller_id: "P012",
        role: "parent",
        args: { student_id: "ST012", from: "2026-11-01", to: "2026-12-21" },
      })
      .expect(200);

    expect(sample.body.data.entries).toEqual([
      {
        log_id: "L045",
        student_id: "ST012",
        date: "2026-11-06",
        text: "Missed the weekly task; rescheduled for next week.",
      },
      {
        log_id: "L046",
        student_id: "ST012",
        date: "2026-12-05",
        text: "Submitted the draft; waiting for mentor feedback.",
      },
      {
        log_id: "L047",
        student_id: "ST012",
        date: "2026-12-10",
        text: "Completed this week's reading and shared notes.",
      },
      {
        log_id: "L048",
        student_id: "ST012",
        date: "2026-12-17",
        text: "Submitted the draft; waiting for mentor feedback.",
      },
    ]);

    // L006 has "17/12/2026" and L023 has "07/12/2026" (DD/MM/YYYY)
    const st006Dec = await request(app)
      .post("/tools/get_progress")
      .send({
        caller_id: "P004",
        role: "parent",
        args: { student_id: "ST006", from: "2026-12-01", to: "2026-12-31" },
      })
      .expect(200);
    expect(st006Dec.body.data.entries).toEqual([
      {
        log_id: "L023",
        student_id: "ST006",
        date: "2026-12-07",
        text: "Finished user interviews and summarised findings.",
      },
    ]);

    // L010 has lowercase "st003"
    const st003 = await request(app)
      .post("/tools/get_progress")
      .send({
        caller_id: "ST003",
        role: "teen",
        args: { student_id: "ST003" },
      })
      .expect(200);
    expect(
      st003.body.data.entries.some(
        (e: { log_id: string }) => e.log_id === "L010"
      )
    ).toBe(true);

    // Invalid date range: from > to
    const badRange = await request(app)
      .post("/tools/get_progress")
      .send({
        caller_id: "ST012",
        role: "teen",
        args: { student_id: "ST012", from: "2026-12-20", to: "2026-11-01" },
      })
      .expect(400);
    expect(badRange.body.error.code).toBe("invalid_request");

    // Ambiguous slash date parameter rejected
    const slashParam = await request(app)
      .post("/tools/get_progress")
      .send({
        caller_id: "ST012",
        role: "teen",
        args: { student_id: "ST012", from: "07/12/2026" },
      })
      .expect(400);
    expect(slashParam.body.error.code).toBe("invalid_request");
  });

  it("search_faqs handles matching, non-matching, conflicting versions, and internal audience filtering", async () => {
    const sample = await request(app)
      .post("/tools/search_faqs")
      .send({
        caller_id: "ST004",
        role: "teen",
        args: { query: "how long is a mentor session" },
      })
      .expect(200);

    expect(sample.body.data.results[0]).toEqual({
      faq_id: "F004",
      question: "How long is a mentor session?",
      answer:
        "A one-on-one mentor session is 45 minutes. Coach check-ins are 30 minutes.",
      updated_at: "2026-02-11",
    });

    // Conflicting FAQ versions: F017 (2026-09-01) supersedes F002 (2025-08-10)
    const rescheduleFaq = await request(app)
      .post("/tools/search_faqs")
      .send({
        caller_id: "P001",
        role: "parent",
        args: { query: "How do I reschedule a session?" },
      })
      .expect(200);
    const rescheduleIds = rescheduleFaq.body.data.results.map(
      (r: { faq_id: string }) => r.faq_id
    );
    expect(rescheduleIds[0]).toBe("F017");
    expect(rescheduleIds).not.toContain("F002");

    // Conflicting refund policy: F018 (2026-07-15) supersedes F003 (2025-06-01)
    const refundFaq = await request(app)
      .post("/tools/search_faqs")
      .send({
        caller_id: "P001",
        role: "parent",
        args: { query: "refund policy" },
      })
      .expect(200);
    expect(refundFaq.body.data.results.map((r: { faq_id: string }) => r.faq_id)).toEqual([
      "F018",
    ]);

    // Internal FAQs (F020, F021) must NEVER be returned to teens or parents
    const parentRetention = await request(app)
      .post("/tools/search_faqs")
      .send({
        caller_id: "P001",
        role: "parent",
        args: { query: "retention discount" },
      })
      .expect(200);
    const parentRetentionIds = parentRetention.body.data.results.map(
      (r: { faq_id: string }) => r.faq_id
    );
    expect(parentRetentionIds).not.toContain("F020");
    expect(parentRetentionIds).not.toContain("F021");

    const teenSla = await request(app)
      .post("/tools/search_faqs")
      .send({
        caller_id: "ST001",
        role: "teen",
        args: { query: "escalation SLA" },
      })
      .expect(200);
    expect(teenSla.body.data.results).toEqual([]);

    // Coaches CAN access internal FAQs
    const coachInternal = await request(app)
      .post("/tools/search_faqs")
      .send({
        caller_id: "C01",
        role: "coach",
        args: { query: "retention discount" },
      })
      .expect(200);
    expect(coachInternal.body.data.results[0].faq_id).toBe("F020");

    const coachSla = await request(app)
      .post("/tools/search_faqs")
      .send({
        caller_id: "C01",
        role: "coach",
        args: { query: "escalation SLA" },
      })
      .expect(200);
    expect(coachSla.body.data.results[0].faq_id).toBe("F021");

    // Non-matching query returns empty results instead of guessing
    const noMatch = await request(app)
      .post("/tools/search_faqs")
      .send({
        caller_id: "ST001",
        role: "teen",
        args: { query: "quantum physics textbook syllabus" },
      })
      .expect(200);
    expect(noMatch.body.data.results).toEqual([]);
  });
});
