"use client";
// Fills the note's draft with what «Ρωτήστε» was asked (patient, template or «Ίδιο πρόγραμμα») and goes on:
//   «Ίδιο πρόγραμμα», or a template, or a patient without a program → the recording (step 3)
//   a patient with a program and nothing more said → step 2 (same program or a new one?)
// If a note was left half-way, it asks first, as step 1 does: continue it, or start this one.
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

import { Panel, PanelTitle } from "@/app/components/paper/StaffSheet";
import { useDraft } from "@/app/lib/notes/DraftContext";
import type { Draft } from "@/app/lib/notes/draft";

export type Start = {
  patient: { id: string | null; label: string }; // id null: a new patient, saved on approval
  stored: Draft["base"]; // the patient's last program, if any
  same: boolean; // «Ίδιο πρόγραμμα» (only with a stored program)
  template: Draft["template"]; // never with «Ίδιο πρόγραμμα»
  templateGone: boolean; // a template was asked for but isn't in the library (archived, another clinic)
};

const green =
  "inline-flex min-h-14 cursor-pointer items-center gap-2.5 bg-action px-6 text-[19px] font-bold text-white hover:bg-action-hover";
const outline =
  "inline-flex min-h-14 cursor-pointer items-center gap-2.5 border-[3px] border-action bg-white px-6 text-[19px] font-bold text-action hover:bg-note-green";

// Where the physio goes once the draft is filled.
export function nextStep(start: Start): string {
  if (start.same || start.template || !start.patient.id || !start.stored) return "/notes/record";
  return `/notes/program?patient=${start.patient.id}`;
}

export function StartSession({ start }: { start: Start }) {
  const router = useRouter();
  const { draft, dispatch, ready } = useDraft();
  const done = useRef(false);

  const unfinished = Boolean(draft.patient && (draft.transcript.trim() || draft.result));

  function begin() {
    done.current = true;
    dispatch({ type: "reset" });
    dispatch({ type: "setPatient", patient: start.patient });
    dispatch({ type: "setMode", mode: start.same ? "same" : "new", base: start.same ? start.stored : null });
    if (start.template) dispatch({ type: "setTemplate", template: start.template });
    router.replace(nextStep(start) as Route);
  }

  useEffect(() => {
    if (ready && !unfinished && !done.current) begin();
    // begin reads only `start` (fixed for this page) and the dispatch/router (stable)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, unfinished]);

  if (!ready || !unfinished || done.current) return <p className="text-muted">Ετοιμάζεται η συνεδρία…</p>;

  return (
    <div className="flex flex-col gap-6">
      <h1 className="font-display text-[34px] leading-tight sm:text-[40px]">Νέα συνεδρία για «{start.patient.label}»</h1>
      <Panel tint="yellow" labelledBy="u-h">
        <PanelTitle id="u-h">Έχετε μια συνεδρία που δεν τελείωσε, για «{draft.patient?.label || "ασθενή χωρίς όνομα"}».</PanelTitle>
        <p>Αν ξεκινήσετε τη νέα, ό,τι είχατε ηχογραφήσει ή γράψει εκεί χάνεται.</p>
        <div className="flex flex-wrap gap-3 pt-1">
          <button type="button" className={green} onClick={begin}>
            Νέα για «{start.patient.label}» <span aria-hidden="true">→</span>
          </button>
          <button type="button" className={outline} onClick={() => router.push(draft.result ? "/notes/review" : "/notes/record")}>
            Συνέχεια στην παλιά
          </button>
        </div>
      </Panel>
      {start.templateGone && (
        <p className="text-muted">
          Το πρότυπο δεν βρέθηκε (ίσως αρχειοθετήθηκε). Μπορείτε να διαλέξετε άλλο στην ηχογράφηση ή στα{" "}
          <Link href="/templates">Πρότυπα</Link>.
        </p>
      )}
    </div>
  );
}
