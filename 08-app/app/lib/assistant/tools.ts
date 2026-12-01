// The tools the assistant may use, for one request. Each tool reads (reads.ts) with the physio's login,
// puts what the physio should see into the Collector (cards, buttons, the page to open), and tells the AI
// only the little it needs to answer: names, ids and numbers, never a note or a diary comment.
// Nothing here writes. The propose_* tools (stage 2) only put a change on a card for the physio's «Ναι»,
// after checking it against the database (the patient really has unseen pain, the card is really open…).
// Ids from the AI are checked as uuids and against the database before use.
import "server-only";

import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import * as z from "zod";

import {
  findPatients,
  findTemplate,
  findTemplates,
  needingAttention,
  patientProgress,
  programWithPatient,
  todayBoard,
} from "@/app/lib/assistant/reads";
import { MAX_CHOICES, PAGE_KEYS, type Collector, type PageKey, type PatientCard, type Proposal } from "@/app/lib/assistant/reply";
import type { PatientSummary } from "@/app/lib/home/progress";
import type { Supabase } from "@/app/lib/supabase/server";
import { TEMPLATE_AREA_MAX, TEMPLATE_NAME_MAX } from "@/app/lib/templates/load";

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

const WAITING = json({ proposed: true, next: "A card asks the physio to confirm. Nothing has changed yet." });
const proposed = (out: Collector, proposal: Proposal) =>
  out.propose(proposal) ? WAITING : json({ error: "Too many changes at once: ask the physio to confirm these first." });

// clinicId: the clinic open now (from the login), sent with each change so the action refuses it if the
// physio has opened another clinic before pressing «Ναι».
export function assistantTools(supabase: Supabase, out: Collector, clinicId: string) {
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
        return json({ sessions: sessions.map(({ id, label, title, done, total }) => ({ session_id: id, name: label, programme: title, sets_done: done, sets_total: total })) });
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

    // ---------- stage 3: start a session ----------

    betaZodTool({
      name: "start_session",
      description:
        "Open «Νέα συνεδρία» (record a session note) with the patient, and if the physio said so, a template or «same programme», " +
        "already filled in. Nothing is saved: the physio records, checks and approves as always. Use a patient_id from find_patients; " +
        "new_patient_name only when the physio clearly says it is a new patient. A template only if the physio named it (find_templates). " +
        "same_programme: the patient keeps their current programme and only today's note is recorded (never with a template).",
      inputSchema: z.object({
        patient_id: z.uuid().optional(),
        new_patient_name: z.string().trim().min(1).max(60).optional().describe("Short name or code only, no surname"),
        template_id: z.uuid().optional(),
        template_with_changes: z.boolean().optional().describe("true if the physio will say changes to the template"),
        same_programme: z.boolean().optional(),
      }),
      run: async ({ patient_id, new_patient_name, template_id, template_with_changes, same_programme }) => {
        if (!patient_id === !new_patient_name) return json({ error: "Give either patient_id or new_patient_name." });
        if (same_programme && template_id) return json({ error: "«Same programme» takes no template: ask the physio which they want." });
        let label = new_patient_name;
        if (patient_id) {
          const progress = await patientProgress(supabase, patient_id, 7);
          if (!progress) return json({ error: "No such patient in this clinic." });
          if (same_programme && !progress.summary.program) return json({ error: "This patient has no programme yet, so there is no «same programme»." });
          label = progress.summary.label;
        }
        let templateName: string | null = null;
        if (template_id) {
          const template = await findTemplate(supabase, template_id);
          if (!template) return json({ error: "No such template in this clinic." });
          templateName = template.name;
        }
        out.startSession({ patientId: patient_id, label: new_patient_name, templateId: template_id, changes: template_with_changes, same: same_programme });
        return json({ opened: "new session", patient: label, template: templateName, same_programme: Boolean(same_programme) });
      },
    }),

    // ---------- stage 2: changes, only proposed ----------

    betaZodTool({
      name: "propose_mark_pain_seen",
      description:
        "Propose marking a patient's home pain reports (7+) as seen («Το είδα»), so the pink tag leaves the lists. " +
        "Only for a patient whose pain_reports_not_seen is above 0. The physio confirms on a card.",
      inputSchema: z.object({ patient_id: z.uuid() }),
      run: async ({ patient_id }) => {
        const progress = await patientProgress(supabase, patient_id, 7);
        if (!progress) return json({ error: "No such patient in this clinic." });
        if (progress.summary.unseenPain === 0) return json({ error: "This patient has no pain report waiting to be seen." });
        return proposed(out, { kind: "see_pain", clinicId, patientId: patient_id, label: progress.summary.label });
      },
    }),

    betaZodTool({
      name: "propose_finish_session",
      description:
        "Propose closing a patient's open card on today's room board («Τέλος»): their phone then shows the home programme. " +
        "Use a session_id from today_board. The physio confirms on a card.",
      inputSchema: z.object({ session_id: z.uuid() }),
      run: async ({ session_id }) => {
        const session = (await todayBoard(supabase)).find((s) => s.id === session_id);
        if (!session) return json({ error: "No such open card in the room today." });
        return proposed(out, { kind: "finish_session", sessionId: session.id, label: session.label });
      },
    }),

    betaZodTool({
      name: "propose_new_program_link",
      description:
        "Propose a new link and QR code for a patient's home programme («Νέος σύνδεσμος»), e.g. when the old one went to the wrong " +
        "person. The old link stops working at once. Use a programme_id from find_patients. The physio confirms on a card.",
      inputSchema: z.object({ programme_id: z.uuid() }),
      run: async ({ programme_id }) => {
        const program = await programWithPatient(supabase, programme_id);
        if (!program) return json({ error: "No such programme in this clinic." });
        return proposed(out, { kind: "new_link", clinicId, programId: program.id, label: program.label, title: program.title });
      },
    }),

    betaZodTool({
      name: "propose_rename_template",
      description:
        "Propose a new name (and, if the physio said one, a new body area) for one of the clinic's templates. " +
        "Use a template id from find_templates. The physio confirms on a card.",
      inputSchema: z.object({
        template_id: z.uuid(),
        new_name: z.string().trim().min(1).max(TEMPLATE_NAME_MAX),
        new_area: z.string().trim().max(TEMPLATE_AREA_MAX).optional().describe("Only if the physio said a new area"),
      }),
      run: async ({ template_id, new_name, new_area }) => {
        const template = await findTemplate(supabase, template_id);
        if (!template) return json({ error: "No such template in this clinic." });
        const area = new_area === undefined ? template.area : new_area || null;
        return proposed(out, { kind: "rename_template", clinicId, templateId: template.id, oldName: template.name, name: new_name, area });
      },
    }),

    betaZodTool({
      name: "propose_archive_template",
      description:
        "Propose archiving one of the clinic's templates (it leaves the library; programmes made from it stay as they are). " +
        "Use a template id from find_templates. The physio confirms on a card.",
      inputSchema: z.object({ template_id: z.uuid() }),
      run: async ({ template_id }) => {
        const template = await findTemplate(supabase, template_id);
        if (!template) return json({ error: "No such template in this clinic." });
        return proposed(out, { kind: "archive_template", clinicId, templateId: template.id, name: template.name });
      },
    }),
  ];
}
