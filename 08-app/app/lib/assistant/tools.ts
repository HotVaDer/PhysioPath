// The tools the assistant may use, for one request. Each tool reads (reads.ts) with the physio's login,
// puts what the physio should see into the Collector (cards, buttons, the page to open), and tells the AI
// only the little it needs to answer: names, ids and numbers, never a note or a diary comment.
// Stage 1: nothing here writes. Ids from the AI are checked as uuids and against the database before use.
import "server-only";

import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import * as z from "zod";

import { findPatients, findTemplates, needingAttention, patientProgress, todayBoard } from "@/app/lib/assistant/reads";
import { MAX_CHOICES, PAGE_KEYS, type Collector, type PageKey, type PatientCard } from "@/app/lib/assistant/reply";
import type { PatientSummary } from "@/app/lib/home/progress";
import type { Supabase } from "@/app/lib/supabase/server";

// What the AI reads about a patient.
const forAi = (p: PatientSummary) => ({
  id: p.id,
  name: p.label,
  programme: p.program?.title ?? null,
  programme_id: p.program?.id ?? null,
  last_day_ticked: p.lastDay,
  active_days_of_last_7: p.activeDays,
  latest_pain: p.latestPain,
  pain_reports_not_seen: p.unseenPain,
});

const card = (p: PatientSummary): PatientCard => ({ kind: "patient", ...p });
const json = (value: unknown) => JSON.stringify(value);

// Only rows the physio may read (RLS), so another clinic's id is "not found" like a made-up one.
const TABLE_FOR: Partial<Record<PageKey, { table: string; live?: boolean }>> = {
  patient: { table: "patients" },
  program: { table: "programs" },
  template: { table: "templates", live: true },
};
async function exists(supabase: Supabase, page: PageKey, id: string): Promise<boolean> {
  const target = TABLE_FOR[page];
  if (!target) return true;
  let query = supabase.from(target.table).select("id").eq("id", id);
  if (target.live) query = query.is("archived_at", null);
  const { data } = await query.maybeSingle();
  return Boolean(data);
}

export function assistantTools(supabase: Supabase, out: Collector) {
  // Patients seen in this request, so choice buttons show the database's names, not the AI's.
  const seen = new Map<string, PatientSummary>();
  const remember = (patients: PatientSummary[]) => patients.forEach((p) => seen.set(p.id, p));

  return [
    betaZodTool({
      name: "find_patients",
      description:
        "Find the clinic's patients whose name matches (Greek name in any case or form, e.g. «Γιώργο» finds «Γιώργος Π.»). " +
        "Returns each match with their latest home programme and home-diary summary. Shows them to the physio as cards.",
      inputSchema: z.object({ name: z.string().min(1).max(60).describe("The name as the physio said it, without articles") }),
      run: async ({ name }) => {
        const found = await findPatients(supabase, name);
        remember(found);
        out.addCards(found.map(card));
        return json({ matches: found.map(forAi) });
      },
    }),

    betaZodTool({
      name: "patients_needing_attention",
      description:
        "Patients who need a look: those with a home pain report of 7+ that nobody marked as seen, then those with a " +
        "programme who ticked nothing for several days. Shows them as cards.",
      inputSchema: z.object({}),
      run: async () => {
        const { pain, quiet } = await needingAttention(supabase);
        remember([...pain, ...quiet]);
        out.addCards([...pain, ...quiet].map(card));
        return json({ pain_not_seen: pain.map(forAi), quiet: quiet.map(forAi) });
      },
    }),

    betaZodTool({
      name: "patient_progress",
      description:
        "One patient's home diary, day by day: exercises done of total, and the pain they reported (0–10). " +
        "Use a patient id from find_patients or patients_needing_attention.",
      inputSchema: z.object({
        patient_id: z.uuid(),
        days: z.union([z.literal(7), z.literal(14), z.literal(28)]).default(14),
      }),
      run: async ({ patient_id, days }) => {
        const progress = await patientProgress(supabase, patient_id, days);
        if (!progress) return json({ error: "No such patient in this clinic." });
        remember([progress.summary]);
        out.addCards([card(progress.summary)]);
        return json({ patient: forAi(progress.summary), days: progress.days });
      },
    }),

    betaZodTool({
      name: "today_board",
      description: "Who is in the room now: the open session cards of today's board, with sets done of total.",
      inputSchema: z.object({}),
      run: async () => {
        const sessions = await todayBoard(supabase);
        out.addCards(sessions);
        return json({ sessions: sessions.map(({ label, title, done, total }) => ({ name: label, programme: title, sets_done: done, sets_total: total })) });
      },
    }),

    betaZodTool({
      name: "find_templates",
      description:
        "The clinic's own exercise templates whose name or body area has these words (all templates if empty). " +
        "Only by the name or area the physio said: never pick a template from symptoms or a diagnosis.",
      inputSchema: z.object({ words: z.string().max(60).optional().describe("Name or area words, e.g. «γόνατο»") }),
      run: async ({ words }) => {
        const templates = await findTemplates(supabase, words);
        out.addCards(templates.map((t) => ({ kind: "template", id: t.id, name: t.name, area: t.area, exercises: t.program.exercises.length })));
        return json({ templates: templates.map((t) => ({ id: t.id, name: t.name, area: t.area, exercises: t.program.exercises.length })) });
      },
    }),

    betaZodTool({
      name: "open_page",
      description:
        "Open a page of the app for the physio. patient, program and template need the id of one you found. " +
        "Pages: home (the room board), patients, patient, program, templates, template (edit one), new_session, settings.",
      inputSchema: z.object({ page: z.enum(PAGE_KEYS), id: z.uuid().optional() }),
      run: async ({ page, id }) => {
        if (id && !(await exists(supabase, page, id))) return json({ error: "Not found in this clinic." });
        const path = out.open(page, id);
        return json(path ? { opened: page } : { error: "This page needs an id." });
      },
    }),

    betaZodTool({
      name: "ask_which_patient",
      description:
        "When more than one patient could be meant, show the physio a button for each so they pick one. " +
        "Use ids you got from find_patients. Then stop and wait for their answer.",
      inputSchema: z.object({ patient_ids: z.array(z.uuid()).min(2).max(MAX_CHOICES) }),
      run: async ({ patient_ids }) => {
        const known = patient_ids.map((id) => seen.get(id)).filter((p): p is PatientSummary => Boolean(p));
        if (known.length < 2) return json({ error: "Use ids from find_patients first." });
        out.addChoices(known.map((p) => ({ label: p.label, send: `Εννοώ τον/την «${p.label}» (${p.id}).` })));
        return json({ shown: known.length });
      },
    }),
  ];
}
