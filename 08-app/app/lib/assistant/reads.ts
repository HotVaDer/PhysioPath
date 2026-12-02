// The assistant's read-only lookups, on top of the loaders the pages already use, with the physio's own
// login: the read policies keep every row to the clinic open now. Nothing here writes.
import "server-only";

import { loadBoard } from "@/app/lib/board/board";
import { loadPatientProgress, loadPatients } from "@/app/lib/home/load";
import { diaryDays, painByDay, summarise, type PatientSummary } from "@/app/lib/home/progress";
import { readProgram } from "@/app/lib/notes/schema";
import { loadTemplate, loadTemplates, type Template } from "@/app/lib/templates/load";
import type { Supabase } from "@/app/lib/supabase/server";
import { MAX_CARDS, type SessionCard } from "@/app/lib/assistant/reply";

// «Μαρία», «μαρια», «ΜΑΡΙΑ» → the same; final ς = σ.
export const fold = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/ς/g, "σ").trim();

// Greek names change ending with case: «τον Γιώργο», «του Γιώργου», «ο Γιώργος». A word matches when the
// label has a word starting with its stem (the word without its last two letters, at least three kept).
// Spoken requests also come back from speech-to-text with a letter wrong («Αντρέα» for «Ανδρέας»): a word of
// 5+ letters still matches with one letter different, added or missing.
const stem = (word: string) => word.slice(0, Math.max(3, word.length - 2));

// Edit distance, stopping early above 1: is `a` at most one change away from `b`?
function nearly(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let changes = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++changes > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return changes + (a.length - i) + (b.length - j) <= 1;
}

function wordMatches(word: string, w: string): boolean {
  if (w.length < 4) return word.startsWith(w);
  if (word.startsWith(stem(w))) return true;
  // One letter off: against the start of the label's word of the same length (cases change the ending).
  const s = stem(w);
  return s.length >= 4 && [s.length - 1, s.length, s.length + 1].some((n) => n >= 4 && nearly(s, word.slice(0, n)));
}

export function nameMatches(label: string, query: string): boolean {
  const words = fold(label).split(/[\s.,-]+/).filter(Boolean);
  const wanted = fold(query).split(/[\s.,-]+/).filter(Boolean);
  if (!wanted.length) return false;
  return wanted.every((w) => words.some((word) => wordMatches(word, w)));
}

export async function findPatients(supabase: Supabase, query: string): Promise<PatientSummary[]> {
  const { patients } = await loadPatients(supabase);
  return patients.filter((p) => nameMatches(p.label, query)).slice(0, MAX_CARDS);
}

// QUIET_DAYS: a patient with a programme who ticked nothing for this many days is listed as quiet.
export const QUIET_DAYS = 5;

function attention(today: string, patients: PatientSummary[]) {
  const pain = patients.filter((p) => p.unseenPain > 0);
  const quietSince = new Date(`${today}T12:00:00Z`);
  quietSince.setUTCDate(quietSince.getUTCDate() - QUIET_DAYS);
  const cutoff = quietSince.toISOString().slice(0, 10);
  const quiet = patients.filter((p) => p.unseenPain === 0 && p.program && (p.lastDay === null || p.lastDay <= cutoff));
  return { pain, quiet };
}

// Who needs a look: pain 7+ not yet seen («Το είδα»), then patients with a programme who went quiet.
export async function needingAttention(supabase: Supabase): Promise<{ pain: PatientSummary[]; quiet: PatientSummary[] }> {
  const { today, patients } = await loadPatients(supabase);
  const { pain, quiet } = attention(today, patients);
  return { pain: pain.slice(0, MAX_CARDS), quiet: quiet.slice(0, MAX_CARDS) };
}

// The same, only how many (the home page's tiles).
export async function attentionCounts(supabase: Supabase): Promise<{ pain: number; quiet: number }> {
  const { today, patients } = await loadPatients(supabase);
  const { pain, quiet } = attention(today, patients);
  return { pain: pain.length, quiet: quiet.length };
}

export type ProgressDay = { day: string; done: number; total: number; pain: number | null };

// One patient's last `days` days: the summary plus, per day, exercises done of total and the pain said.
// null: no such patient in the clinic open now.
export async function patientProgress(
  supabase: Supabase,
  patientId: string,
  days: number,
): Promise<{ summary: PatientSummary; days: ProgressDay[] } | null> {
  const progress = await loadPatientProgress(supabase, patientId, days);
  if (!progress) return null;
  const { today, patient, programs, rows } = progress;
  const [summary] = summarise([{ id: patient.id, label: patient.label }], programs, rows, today);
  const diary = diaryDays(programs, rows, today, days);
  const pains = new Map(painByDay(rows, diary.map((d) => d.day)).map((p) => [p.day, p.pain]));
  return { summary, days: diary.map((d) => ({ day: d.day, done: d.done, total: d.total, pain: pains.get(d.day) ?? null })) };
}

// Who is in the room now (open session cards of the board).
export async function todayBoard(supabase: Supabase): Promise<SessionCard[]> {
  const { cards } = await loadBoard(supabase);
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  return cards.map((card) => ({
    kind: "session",
    id: card.id,
    programId: card.programId,
    label: card.label,
    title: card.title,
    done: sum(card.setsDone),
    total: sum(card.setsTarget),
  }));
}

// One approved program of the clinic with its patient's name, for «Νέος σύνδεσμος». null: not this clinic's.
export async function programWithPatient(supabase: Supabase, programId: string): Promise<{ id: string; label: string; title: string } | null> {
  const { data: program } = await supabase.from("programs").select("id, patient_id, program").eq("id", programId).maybeSingle();
  if (!program) return null;
  const { data: patient } = program.patient_id
    ? await supabase.from("patients").select("label").eq("id", program.patient_id as string).maybeSingle()
    : { data: null };
  const content = readProgram(program.program);
  return {
    id: program.id as string,
    label: (patient?.label as string | undefined) ?? content?.patient_first_name ?? "Ασθενής",
    title: content?.title?.trim() || "Πρόγραμμα για το σπίτι",
  };
}

export const findTemplate = (supabase: Supabase, id: string) => loadTemplate(supabase, id);

// The clinic's templates whose name or area has the words asked for (all of them with no words).
// Only by name or area the physio said: never chosen from symptoms (CLAUDE.md).
export async function findTemplates(supabase: Supabase, query?: string): Promise<Template[]> {
  const templates = await loadTemplates(supabase);
  const wanted = query?.trim();
  if (!wanted) return templates;
  return templates.filter((t) => nameMatches(`${t.name} ${t.area ?? ""}`, wanted));
}
