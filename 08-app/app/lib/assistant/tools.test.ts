// The assistant's tools: what the physio sees comes from the records, ids are checked, nothing is written.
// The lookups (reads.ts) and the database are replaced. All patients are fictional.
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PatientSummary } from "@/app/lib/home/progress";

const reads = vi.hoisted(() => ({
  found: [] as PatientSummary[],
  progress: null as null | { summary: PatientSummary; days: [] },
  board: [] as { kind: "session"; id: string; programId: string; label: string; title: string; done: number; total: number }[],
  template: null as null | { id: string; name: string; area: string | null },
  program: null as null | { id: string; label: string; title: string },
}));
vi.mock("@/app/lib/assistant/reads", () => ({
  findPatients: async () => reads.found,
  needingAttention: async () => ({ pain: [], quiet: [] }),
  patientProgress: async () => reads.progress,
  todayBoard: async () => reads.board,
  findTemplates: async () => [],
  findTemplate: async () => reads.template,
  programWithPatient: async () => reads.program,
}));

const { assistantTools } = await import("@/app/lib/assistant/tools");
const { Collector } = await import("@/app/lib/assistant/reply");

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const patient = (id: string, label: string): PatientSummary => ({
  id,
  label,
  program: null,
  lastDay: null,
  activeDays: 0,
  latestPain: null,
  unseenPain: 0,
});

// A database that has only the rows in `rows` (as RLS would: another clinic's id is simply not there).
function database(rows: string[]) {
  const asked: [string, unknown][] = [];
  const query = {
    select: () => query,
    eq: (k: string, v: unknown) => (asked.push([k, v]), query),
    is: (k: string, v: unknown) => (asked.push([k, v]), query),
    maybeSingle: async () => ({ data: rows.includes(asked.find(([k]) => k === "id")?.[1] as string) ? { id: "x" } : null }),
  };
  return { supabase: { from: vi.fn(() => query) } as never, asked };
}

function tools(rows: string[] = []) {
  const out = new Collector();
  const db = database(rows);
  const list = assistantTools(db.supabase, out, "c1");
  // Each tool takes its own input; the tests pass what that tool expects.
  const tool = (name: string) => list.find((t) => t.name === name) as unknown as { run: (input: unknown) => Promise<unknown> };
  return { out, tool, db };
}

beforeEach(() => {
  reads.found = [];
  reads.progress = null;
  reads.board = [];
  reads.template = null;
  reads.program = null;
});

describe("assistant tools", () => {
  it("find_patients shows the matches as cards and tells the AI names, ids and numbers only", async () => {
    reads.found = [patient(A, "Μαρία Κ."), patient(B, "Μαρία Λ.")];
    const { out, tool } = tools();
    const result = JSON.parse((await tool("find_patients").run({ name: "Μαρία" })) as string);
    expect(result.matches.map((m: { name: string }) => m.name)).toEqual(["Μαρία Κ.", "Μαρία Λ."]);
    expect(Object.keys(result.matches[0])).not.toContain("note");
    expect(out.reply("").cards.map((c) => c.id)).toEqual([A, B]);
  });

  it("ask_which_patient makes buttons with the database's names, only for patients already found", async () => {
    const { out, tool } = tools();
    const before = JSON.parse((await tool("ask_which_patient").run({ patient_ids: [A, B] })) as string);
    expect(before.error).toBeTruthy();
    reads.found = [patient(A, "Μαρία Κ."), patient(B, "Μαρία Λ.")];
    await tool("find_patients").run({ name: "Μαρία" });
    await tool("ask_which_patient").run({ patient_ids: [A, B] });
    expect(out.reply("").choices.map((c) => c.label)).toEqual(["Μαρία Κ.", "Μαρία Λ."]);
    expect(out.reply("").choices[0].send).toContain(A);
  });

  it("open_page opens a patient only if the clinic has them", async () => {
    const missing = tools([]);
    expect(JSON.parse((await missing.tool("open_page").run({ page: "patient", id: A })) as string).error).toBeTruthy();
    expect(missing.out.reply("").navigate).toBeNull();

    const there = tools([A]);
    await there.tool("open_page").run({ page: "patient", id: A });
    expect(there.out.reply("").navigate).toBe(`/patients/${A}`);
  });

  it("open_page for a template checks it isn't archived; a page without an id needs no lookup", async () => {
    const { tool, db, out } = tools([B]);
    await tool("open_page").run({ page: "template", id: B });
    expect(db.asked).toContainEqual(["archived_at", null]);
    await tool("open_page").run({ page: "patients" });
    expect(out.reply("").navigate).toBe("/patients");
  });

  it("no tool writes: changes are only proposed", () => {
    const names = assistantTools(database([]).supabase, new Collector(), "c1").map((t) => t.name);
    expect(names.filter((n) => !n.startsWith("propose_"))).toEqual([
      "find_patients", "patients_needing_attention", "patient_progress", "today_board", "find_templates", "open_page", "ask_which_patient",
      "start_session", // opens «Νέα συνεδρία» filled in; saves nothing
    ]);
  });
});

describe("proposals (stage 2)", () => {
  const json = async (p: Promise<unknown>) => JSON.parse((await p) as string);

  it("«Το είδα» only for a patient of the clinic who really has unseen pain", async () => {
    const { tool, out } = tools();
    expect((await json(tool("propose_mark_pain_seen").run({ patient_id: A }))).error).toMatch(/No such patient/);
    reads.progress = { summary: { ...patient(A, "Μαρία Κ."), unseenPain: 0 }, days: [] };
    expect((await json(tool("propose_mark_pain_seen").run({ patient_id: A }))).error).toMatch(/no pain report/);
    expect(out.reply("").proposals).toEqual([]);

    reads.progress = { summary: { ...patient(A, "Μαρία Κ."), unseenPain: 2 }, days: [] };
    expect((await json(tool("propose_mark_pain_seen").run({ patient_id: A }))).proposed).toBe(true);
    // the clinic comes from the login, the name from the database
    expect(out.reply("").proposals).toEqual([{ kind: "see_pain", clinicId: "c1", patientId: A, label: "Μαρία Κ." }]);
  });

  it("«Τέλος» only for a card open in the room today", async () => {
    const { tool, out } = tools();
    expect((await json(tool("propose_finish_session").run({ session_id: B }))).error).toBeTruthy();
    reads.board = [{ kind: "session", id: B, programId: A, label: "Γιώργος Π.", title: "Ώμος", done: 2, total: 6 }];
    await tool("propose_finish_session").run({ session_id: B });
    expect(out.reply("").proposals).toEqual([{ kind: "finish_session", sessionId: B, label: "Γιώργος Π." }]);
  });

  it("a new link names the patient and programme from the database", async () => {
    const { tool, out } = tools();
    reads.program = { id: A, label: "Ελένη Σ.", title: "Γόνατο" };
    await tool("propose_new_program_link").run({ programme_id: A });
    expect(out.reply("").proposals).toEqual([{ kind: "new_link", clinicId: "c1", programId: A, label: "Ελένη Σ.", title: "Γόνατο" }]);
  });

  it("renaming keeps the area unless a new one was said; asking again replaces the card", async () => {
    const { tool, out } = tools();
    reads.template = { id: B, name: "Γόνατο", area: "Γόνατο" };
    await tool("propose_rename_template").run({ template_id: B, new_name: "Γόνατο ACL" });
    await tool("propose_rename_template").run({ template_id: B, new_name: "Γόνατο μετά ACL" });
    expect(out.reply("").proposals).toEqual([
      { kind: "rename_template", clinicId: "c1", templateId: B, oldName: "Γόνατο", name: "Γόνατο μετά ACL", area: "Γόνατο" },
    ]);
  });

  it("archiving a template that isn't the clinic's proposes nothing", async () => {
    const { tool, out } = tools();
    expect((await json(tool("propose_archive_template").run({ template_id: B }))).error).toBeTruthy();
    expect(out.reply("").proposals).toEqual([]);
  });
});

describe("start_session (stage 3)", () => {
  const json = async (p: Promise<unknown>) => JSON.parse((await p) as string);

  it("opens the session for a patient of the clinic, with the template they named", async () => {
    const { tool, out } = tools();
    reads.progress = { summary: patient(A, "Μαρία Κ."), days: [] };
    reads.template = { id: B, name: "Γόνατο", area: "Γόνατο" };
    expect((await json(tool("start_session").run({ patient_id: A, template_id: B }))).opened).toBe("new session");
    expect(out.reply("").navigate).toBe(`/notes/start?patient=${A}&template=${B}`);
    expect(out.reply("").proposals).toEqual([]); // nothing to confirm: nothing is saved
  });

  it("«Ίδιο πρόγραμμα» only for a patient with a programme, and never with a template", async () => {
    const { tool, out } = tools();
    reads.progress = { summary: patient(A, "Μαρία Κ."), days: [] }; // program: null
    expect((await json(tool("start_session").run({ patient_id: A, same_programme: true }))).error).toMatch(/no programme/);
    expect((await json(tool("start_session").run({ patient_id: A, same_programme: true, template_id: B }))).error).toMatch(/no template/);
    reads.progress = { summary: { ...patient(A, "Μαρία Κ."), program: { id: B, title: "Γόνατο" } }, days: [] };
    await tool("start_session").run({ patient_id: A, same_programme: true });
    expect(out.reply("").navigate).toBe(`/notes/start?patient=${A}&same=1`);
  });

  it("a new patient by short name; never both a patient and a new name; unknown ids open nothing", async () => {
    const { tool, out } = tools();
    expect((await json(tool("start_session").run({ patient_id: A, new_patient_name: "Νίκος" }))).error).toBeTruthy();
    expect((await json(tool("start_session").run({ patient_id: A }))).error).toMatch(/No such patient/);
    expect(out.reply("").navigate).toBeNull();
    await tool("start_session").run({ new_patient_name: "Νίκος Τ." });
    expect(out.reply("").navigate).toBe("/notes/start?label=%CE%9D%CE%AF%CE%BA%CE%BF%CF%82+%CE%A4.");
  });
});
