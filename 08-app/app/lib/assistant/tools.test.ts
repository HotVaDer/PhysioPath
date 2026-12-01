// The assistant's tools: what the physio sees comes from the records, ids are checked, nothing is written.
// The lookups (reads.ts) and the database are replaced. All patients are fictional.
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PatientSummary } from "@/app/lib/home/progress";

const reads = vi.hoisted(() => ({ found: [] as PatientSummary[] }));
vi.mock("@/app/lib/assistant/reads", () => ({
  findPatients: async () => reads.found,
  needingAttention: async () => ({ pain: [], quiet: [] }),
  patientProgress: async () => null,
  todayBoard: async () => [],
  findTemplates: async () => [],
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
  const list = assistantTools(db.supabase, out);
  // Each tool takes its own input; the tests pass what that tool expects.
  const tool = (name: string) => list.find((t) => t.name === name) as unknown as { run: (input: unknown) => Promise<unknown> };
  return { out, tool, db };
}

beforeEach(() => {
  reads.found = [];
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

  it("has no tool that writes (stage 1)", () => {
    const names = assistantTools(database([]).supabase, new Collector()).map((t) => t.name);
    expect(names).toEqual(["find_patients", "patients_needing_attention", "patient_progress", "today_board", "find_templates", "open_page", "ask_which_patient"]);
  });
});
