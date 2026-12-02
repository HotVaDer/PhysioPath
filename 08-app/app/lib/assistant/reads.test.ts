// The assistant's lookups on top of the pages' loaders (replaced here). All patients are fictional.
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PatientSummary } from "@/app/lib/home/progress";

const loaded = vi.hoisted(() => ({ today: "2026-12-01", patients: [] as PatientSummary[] }));
vi.mock("@/app/lib/home/load", () => ({ loadPatients: async () => loaded, loadPatientProgress: vi.fn() }));
vi.mock("@/app/lib/board/board", () => ({ loadBoard: vi.fn() }));
vi.mock("@/app/lib/templates/load", () => ({ loadTemplates: vi.fn() }));

const { findPatients, fold, nameMatches, needingAttention } = await import("@/app/lib/assistant/reads");

const patient = (label: string, extra: Partial<PatientSummary> = {}): PatientSummary => ({
  id: label,
  label,
  program: { id: `p-${label}`, title: "Γόνατο" },
  lastDay: "2026-12-01",
  activeDays: 3,
  latestPain: null,
  unseenPain: 0,
  ...extra,
});
const supabase = {} as never;

beforeEach(() => {
  loaded.patients = [];
});

describe("names", () => {
  it("ignores accents, capitals and final sigma", () => {
    expect(fold("ΜΑΡΊΑ Κώστας")).toBe("μαρια κωστασ");
  });

  it("finds a Greek name in another case, and a short code", () => {
    expect(nameMatches("Γιώργος Π.", "Γιώργο")).toBe(true);
    expect(nameMatches("Γιώργος Π.", "του γιωργου")).toBe(false); // the article is left out by the AI, not here
    expect(nameMatches("Γιώργος Π.", "γιωργου")).toBe(true);
    expect(nameMatches("Μαρία Κ.", "μαρια κ")).toBe(true);
    expect(nameMatches("Ελένη", "Μαρία")).toBe(false);
    expect(nameMatches("Α12", "α12")).toBe(true);
    expect(nameMatches("Μαρία", "")).toBe(false);
  });

  it("forgives one wrong letter in a longer name (speech-to-text), but not a different name", () => {
    expect(nameMatches("Ανδρέας Μ.", "Αντρέα")).toBe(true);
    expect(nameMatches("Γιώργος Π.", "Γιόργο")).toBe(true);
    expect(nameMatches("Κωνσταντίνος", "Κωσταντίνο")).toBe(true); // a letter missing
    expect(nameMatches("Γιώργος Π.", "Γιάννη")).toBe(false);
    expect(nameMatches("Ειρήνη", "Ελένη")).toBe(false);
    expect(nameMatches("Ανδρέας", "Αντώνη")).toBe(false);
  });

  it("findPatients returns only the matches", async () => {
    loaded.patients = [patient("Μαρία Κ."), patient("Μαρία Λ."), patient("Ελένη Σ.")];
    expect((await findPatients(supabase, "Μαρία")).map((p) => p.label)).toEqual(["Μαρία Κ.", "Μαρία Λ."]);
  });
});

describe("needingAttention", () => {
  it("lists unseen pain first, then patients with a programme who went quiet", async () => {
    loaded.patients = [
      patient("Πόνος", { unseenPain: 1, latestPain: { pain: 8, day: "2026-12-01" } }),
      patient("Σιωπή", { lastDay: "2026-11-20" }),
      patient("Ποτέ", { lastDay: null }),
      patient("Ενεργή", { lastDay: "2026-11-30" }),
      patient("Χωρίς πρόγραμμα", { program: null, lastDay: null }),
    ];
    const { pain, quiet } = await needingAttention(supabase);
    expect(pain.map((p) => p.label)).toEqual(["Πόνος"]);
    expect(quiet.map((p) => p.label)).toEqual(["Σιωπή", "Ποτέ"]);
  });
});
