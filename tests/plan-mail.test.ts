import { describe, expect, it } from "vitest";
import { planMailText, rawMail, PLAN_MAIL_SUBJECT } from "@/lib/plan-mail-logic";
import type { BlockDTO, TaskDTO } from "@/lib/plan-logic";

const block = (v: Partial<BlockDTO>) => ({ id: "b", title: "Gym", categoryId: null, date: "2026-12-14", startTime: "18:00", endTime: "19:00", priority: 1, done: false, taskId: null, sortKey: null, ...v }) as BlockDTO;
const task = (v: Partial<TaskDTO>) =>
  ({ id: "t", title: "Tarea", categoryId: null, status: "todo", priority: 2, deadline: null, progress: null, goal: null, scheduled: false, notes: null, links: [], blockCount: 0, subtasks: [], repeat: null, repeatEvery: 1, weeklyReset: false, order: 0, doneAt: null, ...v }) as TaskDTO;

describe("mail del plan", () => {
  it("los próximos 7 días y las tareas abiertas, sin las terminadas", () => {
    const text = planMailText({
      today: "2026-12-14",
      start: "2026-12-14",
      blocks: [block({ id: "b1" }), block({ id: "b2", title: "Libre", date: "2026-12-15", startTime: null, endTime: null })],
      tasks: [task({ id: "t1", title: "Vieja", deadline: "2026-12-10" }), task({ id: "t2", title: "Hecha", status: "done" }), task({ id: "t3", title: "Sin fecha" })],
      categories: new Map(),
      priorityBlockId: "b1",
    });
    expect(text).toContain("PRIORIDAD DE HOY: Gym (18:00–19:00)");
    expect(text).toContain("[ ] 18:00–19:00 Gym");
    expect(text).toContain("· Libre");
    expect(text).toContain("Vieja · Sin empezar · venció hace 4 días");
    expect(text).not.toContain("Hecha");
    expect(text).toContain("TAREAS ABIERTAS (2)");
  });
  it("arma un mail con asunto con tildes", () => {
    const raw = Buffer.from(rawMail("a@b.com", PLAN_MAIL_SUBJECT, "hola"), "base64url").toString("utf8");
    expect(raw).toContain("To: a@b.com");
    expect(raw).toContain("Subject: =?UTF-8?B?");
  });
});
