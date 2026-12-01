// «Νέα συνεδρία» started from «Ρωτήστε» («Νέα συνεδρία για τη Μαρία με το πρότυπο γόνατος»): the assistant
// opens this page, which fills the note's draft (this tab's sessionStorage, DraftProvider) and goes on to
// the right step. It saves nothing: the physio still records, checks and approves as always.
//   ?patient=<id>          a patient of the clinic (checked here; unknown → step 1)
//   ?label=<short name>    a new patient instead (saved only when the note is approved)
//   ?template=<id>         start from this template of the clinic (checked here; gone → without it)
//   ?changes=1             «Με αλλαγές» instead of «Όπως είναι»
//   ?same=1                «Ίδιο πρόγραμμα» (the patient's stored program; never with a template)
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import * as z from "zod";

import { StaffSheet } from "@/app/components/paper/StaffSheet";
import { readProgram } from "@/app/lib/notes/schema";
import { requireMember } from "@/app/lib/onboarding/session";
import { loadTemplate } from "@/app/lib/templates/load";

import { StartSession, type Start } from "./StartSession";

export const metadata: Metadata = { title: "Νέα συνεδρία" };

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function StartPage({ searchParams }: PageProps<"/notes/start">) {
  const { profile, supabase } = await requireMember();
  const params = await searchParams;
  const patientId = z.uuid().safeParse(one(params.patient));
  const label = z.string().trim().min(1).max(60).safeParse(one(params.label));
  const templateId = z.uuid().safeParse(one(params.template));
  const same = one(params.same) === "1";

  let patient: Start["patient"];
  let stored: Start["stored"] = null;
  if (patientId.success) {
    // RLS: only this clinic's patients and programs are visible.
    const [{ data: row }, { data: last }] = await Promise.all([
      supabase.from("patients").select("id, label").eq("id", patientId.data).is("archived_at", null).maybeSingle(),
      supabase.from("programs").select("id, approved_at, program").eq("patient_id", patientId.data).order("approved_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (!row) redirect("/notes/new");
    patient = { id: row.id as string, label: row.label as string };
    const program = last ? readProgram(last.program) : null;
    if (last && program) stored = { programId: last.id as string, approvedAt: last.approved_at as string, program };
  } else if (label.success) {
    patient = { id: null, label: label.data };
  } else {
    redirect("/notes/new");
  }

  const template = !same && templateId.success ? await loadTemplate(supabase, templateId.data) : null;

  return (
    <StaffSheet profile={profile} current="new">
      <StartSession
        start={{
          patient,
          stored,
          same: same && stored !== null,
          template: template ? { id: template.id, name: template.name, asIs: one(params.changes) !== "1" } : null,
          templateGone: templateId.success && !same && !template,
        }}
      />
    </StaffSheet>
  );
}
