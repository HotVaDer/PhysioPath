// What OpenAI's speech-to-text should expect when the physio speaks to «Ρωτήστε»: short requests to the app,
// the clinic's patient names (short names or codes) and template names. Without it, a 2-second «Δείξε μου
// τον Ανδρέα» was heard with the clinical-dictation hint (Cypriot words, exercise terms) and names came out
// wrong. A hint only steers spelling: it can't add words that weren't said.
// The names go to OpenAI with the audio, which already holds them when they are spoken; only short names or
// codes are stored in the app (never surnames), and only fictional patients until the privacy checklist is done.
import "server-only";

import type { Supabase } from "@/app/lib/supabase/server";

// Speech models read only a limited prompt, so it is kept short: the most recent patients first.
export const MAX_HINT = 900;
const MAX_PATIENTS = 60;
const MAX_TEMPLATES = 30;

const COMMANDS =
  "Ερωτήσεις και εντολές φυσιοθεραπευτή προς την εφαρμογή, συχνά στην κυπριακή διάλεκτο: " +
  "Ποιοι έχουν πόνο; Ποιοι χρειάζονται προσοχή; Ποιοι δεν κάνουν τις ασκήσεις τους; Ποιος είναι στην αίθουσα; " +
  "Δείξε μου τον/την, Άνοιξε, Πώς πάει ο/η, Νέα συνεδρία για, Ηχογράφηση για, ίδιο πρόγραμμα, με το πρότυπο, " +
  "Είδα τον πόνο, Τελείωσε, νέος σύνδεσμος, μετονόμασε, αρχειοθέτησε, Ασθενείς, Πρότυπα, Ρυθμίσεις. " +
  "Ίντα κάμνει, πόσο πονεί, τζιαι, εν.";

export function buildAssistantHint(patients: string[], templates: string[]): string {
  const list = (title: string, names: string[]) => (names.length ? ` ${title}: ${names.join(", ")}.` : "");
  let hint = COMMANDS + list("Ασθενείς", patients) + list("Πρότυπα", templates);
  // Too long: fewer names, from the oldest end of each list.
  for (let p = patients.length, t = templates.length; hint.length > MAX_HINT && (p > 0 || t > 0); ) {
    if (p >= t && p > 0) p--;
    else t--;
    hint = COMMANDS + list("Ασθενείς", patients.slice(0, p)) + list("Πρότυπα", templates.slice(0, t));
  }
  return hint.slice(0, MAX_HINT);
}

// With the physio's login: only the open clinic's patients (not archived) and templates (RLS).
export async function assistantHint(supabase: Supabase): Promise<string> {
  const [patients, templates] = await Promise.all([
    supabase.from("patients").select("label").is("archived_at", null).order("created_at", { ascending: false }).limit(MAX_PATIENTS),
    supabase.from("templates").select("name").is("archived_at", null).order("uses", { ascending: false }).limit(MAX_TEMPLATES),
  ]);
  const names = (rows: unknown, key: string) =>
    ((rows as Record<string, unknown>[] | null) ?? []).map((r) => String(r[key] ?? "").trim()).filter(Boolean);
  return buildAssistantHint(names(patients.data, "label"), names(templates.data, "name"));
}
