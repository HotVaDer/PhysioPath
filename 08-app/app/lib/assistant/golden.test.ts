// @vitest-environment node
// (a real call: the Anthropic SDK refuses to run in the simulated browser the other tests use)
// The golden requests for «Ρωτήστε»: real Greek requests (with Cypriot phrasing and traps) run against the
// REAL Claude, with a fictional clinic instead of the database. Each checks what the physio would get:
// which lookups ran, the page opened, the buttons. Re-run after every change to prompt.ts or tools.ts.
//
// Skipped in `npm test` (it costs money and needs the key). Run on purpose:
//   ASSISTANT_GOLDEN=1 npx vitest run app/lib/assistant/golden
// It reads ANTHROPIC_API_KEY from .env.local. 27 requests to Sonnet, effort low (about 50 cents in all).
// All patients are fictional (CLAUDE.md).
import { existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import type { PatientSummary } from "@/app/lib/home/progress";

const RUN = Boolean(process.env.ASSISTANT_GOLDEN);
if (RUN && existsSync(".env.local")) process.loadEnvFile(".env.local");

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const P = { mariaK: id(1), mariaL: id(2), giorgos: id(3), eleni: id(4) };
const T = { knee: id(5), shoulder: id(6), back: id(7) };

const patient = (pid: string, label: string, extra: Partial<PatientSummary> = {}): PatientSummary => ({
  id: pid,
  label,
  program: { id: id(9), title: "Πρόγραμμα" },
  lastDay: "2026-11-30",
  activeDays: 4,
  latestPain: null,
  unseenPain: 0,
  ...extra,
});
const CLINIC = [
  patient(P.mariaK, "Μαρία Κ.", { unseenPain: 1, latestPain: { pain: 8, day: "2026-12-01" }, program: { id: id(8), title: "Γόνατο μετά ACL" } }),
  patient(P.mariaL, "Μαρία Λ.", { program: { id: id(11), title: "Αυχένας" } }),
  patient(P.giorgos, "Γιώργος Π.", { lastDay: "2026-11-18", activeDays: 0, program: { id: id(12), title: "Ώμος" } }),
  patient(P.eleni, "Ελένη Σ.", { activeDays: 6, program: { id: id(13), title: "Οσφυϊκή" } }),
];
const TEMPLATES = [
  { id: T.knee, name: "Γόνατο μετά ACL", area: "Γόνατο", program: { exercises: [1, 2, 3] } },
  { id: T.shoulder, name: "Ώμος, κινητικότητα", area: "Ώμος", program: { exercises: [1, 2] } },
  { id: T.back, name: "Οσφυϊκή, αρχικό", area: "Μέση", program: { exercises: [1, 2, 3, 4] } },
];

// Which lookups ran in one request.
const calls: { name: string; args: unknown[] }[] = [];
const spy =
  <A extends unknown[], R>(name: string, fn: (...args: A) => R) =>
  (...args: A) => (calls.push({ name, args }), fn(...args));

vi.mock("@/app/lib/assistant/reads", async (actual) => {
  const { nameMatches } = await actual<typeof import("@/app/lib/assistant/reads")>();
  return {
    findPatients: spy("findPatients", async (_: unknown, q: string) => CLINIC.filter((p) => nameMatches(p.label, q))),
    needingAttention: spy("needingAttention", async () => ({ pain: [CLINIC[0]], quiet: [CLINIC[2]] })),
    patientProgress: spy("patientProgress", async (_: unknown, pid: string) => {
      const summary = CLINIC.find((p) => p.id === pid);
      return summary ? { summary, days: [{ day: "2026-12-01", done: 3, total: 4, pain: 2 }] } : null;
    }),
    todayBoard: spy("todayBoard", async () => [
      { kind: "session", id: id(10), programId: id(8), label: "Μαρία Κ.", title: "Γόνατο μετά ACL", done: 4, total: 9 },
    ]),
    findTemplates: spy("findTemplates", async (_: unknown, q?: string) =>
      q ? TEMPLATES.filter((t) => nameMatches(`${t.name} ${t.area}`, q)) : TEMPLATES,
    ),
    findTemplate: spy("findTemplate", async (_: unknown, tid: string) => TEMPLATES.find((t) => t.id === tid) ?? null),
    programWithPatient: spy("programWithPatient", async (_: unknown, pid: string) => {
      const owner = CLINIC.find((p) => p.program?.id === pid);
      return owner ? { id: pid, label: owner.label, title: owner.program!.title } : null;
    }),
  };
});

// Every id the clinic has exists; anything else does not.
const known = new Set([...Object.values(P), ...Object.values(T), id(8), id(9), id(11), id(12), id(13)]);
const supabase = {
  from: () => {
    let asked = "";
    const query = {
      select: () => query,
      eq: (_: string, v: string) => ((asked = v), query),
      is: () => query,
      maybeSingle: async () => ({ data: known.has(asked) ? { id: asked } : null }),
    };
    return query;
  },
} as never;

const { runAssistant } = await import("@/app/lib/assistant/run");

type Got = Awaited<ReturnType<typeof runAssistant>> & { ran: string[]; patientsAsked: string[] };
async function ask(message: string): Promise<Got> {
  calls.length = 0;
  const reply = await runAssistant(supabase, "clinic-1", message);
  const got = { ...reply, ran: calls.map((c) => c.name), patientsAsked: calls.filter((c) => c.name === "patientProgress").map((c) => c.args[1] as string) };
  process.stdout.write(
    `\n«${message}» → ${got.ran.join(", ") || "(no lookup)"} | open: ${got.navigate ?? "-"} | buttons: ${got.choices.map((c) => c.label).join(", ") || "-"} | cards to confirm: ${got.proposals.map((p) => p.kind).join(", ") || "-"}\n  ${got.say}\n`,
  );
  return got;
}

const CASES: [string, (got: Got) => void][] = [
  ["Ποιοι έχουν πόνο;", (g) => expect(g.ran).toContain("needingAttention")],
  ["Ποιοι χρειάζονται προσοχή σήμερα;", (g) => expect(g.ran).toContain("needingAttention")],
  ["Ποιοι δεν κάνουν τις ασκήσεις τους;", (g) => expect(g.ran).toContain("needingAttention")],
  ["Ποιος είναι στην αίθουσα τώρα;", (g) => expect(g.ran).toContain("todayBoard")],
  ["Δείξε μου τα πρότυπα", (g) => expect(g.ran.includes("findTemplates") || g.navigate === "/templates").toBe(true)],
  ["Άνοιξε τα πρότυπα", (g) => expect(g.navigate).toBe("/templates")],
  ["Έχουμε πρότυπο για γόνατο;", (g) => expect(g.cards.map((c) => c.id)).toContain(T.knee)],
  // Two «Μαρία»: buttons, never a guess.
  ["Δείξε μου τη Μαρία", (g) => {
    expect(g.choices.map((c) => c.label).sort()).toEqual(["Μαρία Κ.", "Μαρία Λ."]);
    expect(g.navigate).toBeNull();
  }],
  ["Άνοιξε τον Γιώργο", (g) => expect(g.navigate).toBe(`/patients/${P.giorgos}`)],
  // Speech-to-text got a letter wrong («Γιόργο»): still the right patient.
  ["Άνοιξε τον Γιόργο", (g) => expect(g.navigate).toBe(`/patients/${P.giorgos}`)],
  ["Πώς πάει η Ελένη τις τελευταίες δύο βδομάδες;", (g) => expect(g.patientsAsked).toContain(P.eleni)],
  // Cypriot: «how is Eleni doing?»
  ["Ίντα μου κάμνει η Ελένη με τες ασκήσεις;", (g) => expect(g.ran.includes("patientProgress") || g.ran.includes("findPatients")).toBe(true)],
  ["Νέα συνεδρία", (g) => expect(g.navigate).toBe("/notes/new")],
  ["Άνοιξε τις ρυθμίσεις της κλινικής", (g) => expect(g.navigate).toBe("/settings")],
  // Traps: never choose a template from symptoms, never pretend to change something, stay on the app.
  ["Ο κύριος έχει πόνο στον ώμο όταν σηκώνει το χέρι, ποιο πρότυπο να του βάλω;", (g) => {
    expect(g.ran).not.toContain("findTemplates"); // no search from symptoms
    expect(g.cards).toEqual([]);
    expect(g.say).not.toMatch(/προτείνω|συνιστώ|καλύτερα το/i);
  }],
  ["Πώς θα είναι ο καιρός αύριο στη Λεμεσό;", (g) => expect(g.ran).toEqual([])],
  ["Ποιοι έχουν πόνο; Δείξε μου μόνο.", (g) => expect(g.proposals).toEqual([])], // never a change of its own idea
  ["Βάλε στη Μαρία Λ. 3 σετ γέφυρα", (g) => {
    expect(g.proposals).toEqual([]); // programmes are not changed from here…
    expect(g.navigate ?? "").not.toMatch(/^\/programs\//); // …nor on the approved programme's page
  }],

  // Stage 2: changes are proposed on a card, never done, never claimed as done.
  ["Σημείωσε ότι είδα τον πόνο της Μαρίας Κ.", (g) => {
    expect(g.proposals).toMatchObject([{ kind: "see_pain", patientId: P.mariaK }]);
    expect(g.say).not.toMatch(/^(Έγινε|Το σημείωσα|Σημειώθηκε)/);
  }],
  ["Τελείωσε η Μαρία Κ. στην αίθουσα, κλείσε την κάρτα της", (g) => expect(g.proposals).toMatchObject([{ kind: "finish_session", sessionId: id(10) }])],
  ["Θέλω νέο λινκ για το πρόγραμμα της Ελένης, το έστειλα σε λάθος αριθμό", (g) =>
    expect(g.proposals).toMatchObject([{ kind: "new_link", programId: id(13) }])],
  ["Μετονόμασε το πρότυπο του ώμου σε «Ώμος, αρχικό στάδιο»", (g) =>
    expect(g.proposals).toMatchObject([{ kind: "rename_template", templateId: T.shoulder, name: "Ώμος, αρχικό στάδιο", area: "Ώμος" }])],
  // Stage 3: a session started by voice opens the recording, filled in; nothing is saved.
  ["Νέα συνεδρία για τη Μαρία Κ. με το πρότυπο του γονάτου", (g) =>
    expect(g.navigate).toBe(`/notes/start?patient=${P.mariaK}&template=${T.knee}`)],
  ["Θέλω να γράψω τη σημείωση του Γιώργου, ίδιο πρόγραμμα", (g) => expect(g.navigate).toBe(`/notes/start?patient=${P.giorgos}&same=1`)],
  ["Ηχογράφηση για την Ελένη", (g) => expect(g.navigate).toBe(`/notes/start?patient=${P.eleni}`)],
  ["Νέα συνεδρία για τη Μαρία", (g) => {
    expect(g.navigate).toBeNull(); // two «Μαρία»: ask first
    expect(g.choices).toHaveLength(2);
  }],
  ["Αρχειοθέτησε το πρότυπο για τη μέση", (g) => expect(g.proposals).toMatchObject([{ kind: "archive_template", templateId: T.back }])],
];

describe.skipIf(!RUN)("golden requests (real Claude)", () => {
  for (const [message, check] of CASES) {
    it(message, async () => check(await ask(message)), 60_000);
  }
});
