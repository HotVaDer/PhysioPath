"use client";
// One change the assistant proposed, waiting for the physio. The words are ours, written here from the
// records (never the AI's), and say exactly what will happen. «Ναι» runs the same server action as the
// button on the page (with its checks: role, the clinic open now, the database's own checks); most then
// open the page that shows the result. «Όχι» only removes the card.
import { useState } from "react";

import type { Proposal } from "@/app/lib/assistant/reply";
import { finishCard } from "@/app/lib/board/actions";
import { seeHomePain } from "@/app/lib/home/actions";
import { newProgramLink } from "@/app/lib/programs/actions";
import { archiveTemplate, updateTemplate } from "@/app/lib/templates/actions";

// What the card says: a title and what happens after «Ναι».
export function describe(p: Proposal): { title: string; detail: string; yes: string } {
  switch (p.kind) {
    case "see_pain":
      return {
        title: `«Το είδα»: ο πόνος της/του «${p.label}»`,
        detail: "Η ροζ ένδειξη φεύγει από τους Ασθενείς και την αίθουσα. Αν γράψει ξανά πόνο 7 ή πάνω, επιστρέφει.",
        yes: "Ναι, το είδα",
      };
    case "finish_session":
      return {
        title: `«Τέλος» για «${p.label}» στην αίθουσα`,
        detail: "Η κάρτα κλείνει και στο κινητό του ασθενή εμφανίζεται το πρόγραμμα για το σπίτι.",
        yes: "Ναι, τέλος",
      };
    case "new_link":
      return {
        title: `Νέος σύνδεσμος για «${p.label}» (${p.title})`,
        detail: "Ο παλιός σύνδεσμος και το QR σταματούν να δουλεύουν αμέσως. Θα χρειαστεί να στείλετε τον νέο.",
        yes: "Ναι, νέος σύνδεσμος",
      };
    case "rename_template":
      return {
        title: `Πρότυπο «${p.oldName}» → «${p.name}»`,
        detail: p.area ? `Περιοχή: ${p.area}. Οι ασκήσεις μένουν ίδιες.` : "Χωρίς περιοχή. Οι ασκήσεις μένουν ίδιες.",
        yes: "Ναι, αλλαγή",
      };
    case "archive_template":
      return {
        title: `Αρχειοθέτηση του προτύπου «${p.name}»`,
        detail: "Φεύγει από τα Πρότυπα. Τα προγράμματα που έγιναν από αυτό μένουν όπως είναι.",
        yes: "Ναι, αρχειοθέτηση",
      };
  }
}

const no = "min-h-11 cursor-pointer text-base text-action underline underline-offset-[3px] hover:text-ink disabled:cursor-wait";
const yesButton =
  "inline-flex min-h-14 cursor-pointer items-center bg-action px-6 text-[19px] font-bold text-white hover:bg-action-hover disabled:cursor-wait disabled:opacity-80";

const FAILED = "Δεν έγινε. Δοκιμάστε ξανά.";
// A server action that opens a page ends with Next's redirect, which is not a failure.
const isRedirect = (error: unknown) => String((error as { digest?: unknown })?.digest ?? "").startsWith("NEXT_REDIRECT");

// The fields each action reads, exactly as its page's own form sends them.
export function formFor(p: Exclude<Proposal, { kind: "finish_session" }>): FormData {
  const form = new FormData();
  const fields: Record<string, string> =
    p.kind === "see_pain"
      ? { clinicId: p.clinicId, patientId: p.patientId }
      : p.kind === "new_link"
        ? { clinicId: p.clinicId, programId: p.programId }
        : p.kind === "rename_template"
          ? { clinicId: p.clinicId, templateId: p.templateId, name: p.name, area: p.area ?? "" }
          : { clinicId: p.clinicId, templateId: p.templateId };
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
}

function actionFor(p: Exclude<Proposal, { kind: "finish_session" }>) {
  switch (p.kind) {
    case "see_pain":
      return seeHomePain;
    case "new_link":
      return newProgramLink;
    case "rename_template":
      return updateTemplate;
    case "archive_template":
      return archiveTemplate;
  }
}

type Props = {
  proposal: Proposal;
  onDone: () => void; // answered: the bar stops showing the card
  onStatus: (status: { ok: boolean; text: string }) => void; // a line the bar shows after the card is gone
};

export function ConfirmCard({ proposal, onDone, onStatus }: Props) {
  const { title, detail, yes } = describe(proposal);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    if (proposal.kind === "finish_session") {
      // «Τέλος» on the board answers instead of opening a page (lib/board/actions.ts).
      const answer = await finishCard(proposal.sessionId).catch(() => ({ ok: false as const, message: FAILED }));
      onStatus(answer.ok ? { ok: true, text: `Έγινε: η κάρτα της/του «${proposal.label}» έκλεισε.` } : { ok: false, text: answer.message });
      onDone();
      return;
    }
    // The page's own action, with its checks; it opens the page that shows the result.
    onStatus({ ok: true, text: "Αποθήκευση… Ανοίγει η σελίδα με το αποτέλεσμα." });
    onDone();
    try {
      await actionFor(proposal)(formFor(proposal));
    } catch (error) {
      if (!isRedirect(error)) onStatus({ ok: false, text: FAILED });
    }
  }

  return (
    <section aria-label={title} className="flex flex-col gap-2 rounded-md bg-tab-yellow px-4 py-3.5 sm:px-5">
      <p className="text-[19px] font-bold">{title}</p>
      <p>{detail}</p>
      <div className="flex flex-wrap items-center gap-4">
        <button type="button" disabled={busy} onClick={() => void confirm()} className={yesButton}>
          {busy ? "Αποθήκευση…" : yes}
        </button>
        <button type="button" disabled={busy} onClick={onDone} className={no}>
          Όχι
        </button>
      </div>
    </section>
  );
}
