"use client";
// «Ρωτήστε»: one line under the top bar of every staff page (physios and owners) where the physio types or
// says what they want («Ποιοι έχουν πόνο;», «Δείξε μου τη Μαρία»). The answer opens under it: one or two
// sentences, the cards the tools found (each a link to its page), buttons when it needs to know which
// patient, and sometimes it opens a page by itself. A change is never made here by the AI: it shows as a
// yellow card (ConfirmCard) and only the physio's «Ναι» runs it.
// The conversation is kept in this browser tab (sessionStorage), so it is still there after a page opens.
// Stage 4, `home`: the same assistant as the top of the home page for physios and owners: a large box, today's
// numbers as tiles (each asks its question), and examples always shown. The board stays under it.
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";

import { ConfirmCard } from "@/app/components/assistant/ConfirmCard";
import { fieldBox } from "@/app/components/paper/LineField";
import { FormAlert } from "@/app/components/paper/Notes";
import { askAssistant, type AskResponse, type Turn } from "@/app/lib/assistant/api";
import { PAGES, type Card, type Choice } from "@/app/lib/assistant/reply";
import { cx } from "@/app/lib/cx";
import { ApiError, transcribeAudio } from "@/app/lib/notes/api";
import { useRecorder } from "@/app/lib/notes/useRecorder";

export const STORAGE_KEY = "physiopath:assistant:v1";

export const SUGGESTIONS = ["Ποιοι χρειάζονται προσοχή;", "Ποιοι είναι στην αίθουσα τώρα;", "Δείξε μου τα πρότυπα"];
// On the home page the tiles ask the first two; these show what else it does.
export const HOME_SUGGESTIONS = ["Δείξε μου τα πρότυπα", "Νέα συνεδρία", "Άνοιξε τους ασθενείς"];

// Today's numbers for the home page (counted by the page under the physio's login).
export type Today = { room: number; pain: number; quiet: number };
export const TILE_QUESTIONS = {
  room: "Ποιοι είναι στην αίθουσα τώρα;",
  pain: "Ποιοι έχουν πόνο στο σπίτι;",
  quiet: "Ποιοι δεν κάνουν τις ασκήσεις τους;",
} as const;

type Saved = { turns: Turn[]; asked: string | null; reply: AskResponse | null };
const EMPTY: Saved = { turns: [], asked: null, reply: null };

function load(): Saved {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null");
    if (!saved || !Array.isArray(saved.turns)) return EMPTY;
    // An answer saved before stage 2 has no proposals.
    return saved.reply ? { ...saved, reply: { ...saved.reply, proposals: saved.reply.proposals ?? [] } } : saved;
  } catch {
    return EMPTY;
  }
}

const small =
  "inline-flex min-h-[52px] cursor-pointer items-center gap-2 px-4 text-[17px] font-bold disabled:cursor-wait disabled:opacity-70";

export function AssistantBar({ home }: { home?: Today } = {}) {
  const router = useRouter();
  const inputId = useId();
  const [text, setText] = useState("");
  const [saved, setSaved] = useState<Saved>(EMPTY);
  const [busy, setBusy] = useState<"asking" | "hearing" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => setSaved(load()), []);
  function keep(next: Saved) {
    setSaved(next);
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // private mode or full: the answer still shows, it just won't survive opening a page
    }
  }

  // shown: what the physio sees as their question (a button's label), when it differs from what is sent.
  async function ask(message: string, shown = message) {
    const clean = message.trim();
    if (!clean || busy) return;
    setBusy("asking");
    setError(null);
    setStatus(null);
    try {
      const reply = await askAssistant(clean, saved.turns);
      const turns: Turn[] = [...saved.turns, { role: "user" as const, text: clean }, { role: "assistant" as const, text: reply.say }].slice(-12);
      keep({ turns, asked: shown, reply });
      setText("");
      if (reply.navigate) router.push(reply.navigate as Route);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Κάτι πήγε στραβά. Δοκιμάστε ξανά.");
    } finally {
      setBusy(null);
    }
  }

  const recorder = useRecorder(async (audio) => {
    setBusy("hearing");
    setError(null);
    try {
      const { text: heard } = await transcribeAudio(audio, "assistant");
      setBusy(null);
      if (heard.trim()) await ask(heard);
      else setError("Δεν ακούστηκε τίποτα. Δοκιμάστε ξανά πιο κοντά στο μικρόφωνο.");
    } catch (e) {
      setBusy(null);
      setError(e instanceof ApiError ? e.message : "Η ηχογράφηση δεν διαβάστηκε. Δοκιμάστε ξανά.");
    }
  });
  const recording = recorder.state === "recording";

  // A card answered («Ναι» or «Όχι»): it goes, from the screen and from what is kept for the next page.
  function answered(index: number) {
    const current = load();
    if (!current.reply) return;
    keep({ ...current, reply: { ...current.reply, proposals: current.reply.proposals.filter((_, i) => i !== index) } });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void ask(text);
  }

  const { reply, asked } = saved;
  const big = Boolean(home);
  const suggestions = big ? HOME_SUGGESTIONS : SUGGESTIONS;
  return (
    <section aria-label="Ρωτήστε" className={big ? "flex flex-col gap-1 pb-6" : "border-b-2 border-hairline bg-sheet"}>
      <div className={cx("flex flex-col gap-3", big ? "" : "mx-auto max-w-[1360px] px-4 py-3 sm:px-6")}>
        {home && (
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-[30px] leading-tight sm:text-[34px]">Τι θέλετε να κάνετε;</h2>
            <p className="text-muted">
              Γράψτε ή πατήστε «Μιλήστε», π.χ. «Νέα συνεδρία για τη Μαρία με το πρότυπο γόνατος» ή «Είδα τον πόνο του Γιώργου».
              Κάθε αλλαγή περιμένει το δικό σας «Ναι».
            </p>
          </div>
        )}
        {home && <TodayTiles today={home} onAsk={(q) => void ask(q)} disabled={busy !== null || recording} />}
        <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
          <label htmlFor={inputId} className="sr-only">
            Ρωτήστε την εφαρμογή
          </label>
          <input
            id={inputId}
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder="Ρωτήστε… π.χ. «Ποιοι έχουν πόνο;»"
            autoComplete="off"
            maxLength={1000}
            disabled={recording}
            className={cx(fieldBox(), "min-w-0 flex-1 basis-[240px]", big && "min-h-16 text-2xl")}
          />
          <button
            type="button"
            onClick={() => (recording ? recorder.stop() : void recorder.start())}
            disabled={busy !== null}
            aria-pressed={recording}
            className={cx(small, "border-[3px] border-action", recording ? "bg-tab-pink text-ink" : "bg-white text-action hover:bg-note-green")}
          >
            {recording ? `Τέλος (${Math.floor(recorder.elapsed)} δ.)` : "Μιλήστε"}
          </button>
          <button type="submit" disabled={busy !== null || recording || !text.trim()} className={cx(small, "bg-action text-white hover:bg-action-hover")}>
            {busy === "asking" ? "Ψάχνω…" : busy === "hearing" ? "Ακούω…" : "Ρωτήστε"}
          </button>
        </form>

        {(big || focused || (!reply && !text)) && !busy && !recording && (
          <ul aria-label="Παραδείγματα" className="flex flex-wrap gap-2">
            {suggestions.map((suggestion) => (
              <li key={suggestion}>
                {/* onMouseDown: keep the click from blurring the box first, which would hide these buttons */}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void ask(suggestion)}
                  className="min-h-11 cursor-pointer rounded-full border-2 border-hairline bg-white px-3.5 text-base text-action hover:border-action"
                >
                  {suggestion}
                </button>
              </li>
            ))}
          </ul>
        )}

        <FormAlert>{error ?? recorder.error ?? (status && !status.ok ? status.text : null)}</FormAlert>
        {status?.ok && (
          <p role="status" className="bg-note-green px-4 py-3 font-semibold">
            {status.text}
          </p>
        )}

        {reply && (
          <div className="flex flex-col gap-3 rounded-md border-2 border-hairline bg-white px-4 py-3.5 sm:px-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-muted">«{asked}»</p>
              <button type="button" onClick={() => (keep(EMPTY), setStatus(null))} className="min-h-11 cursor-pointer text-base text-action underline underline-offset-[3px] hover:text-ink">
                Κλείσιμο
              </button>
            </div>
            <p aria-live="polite" className="text-[19px]">
              {reply.say}
            </p>
            {reply.proposals.map((proposal, index) => (
              <ConfirmCard
                key={`${proposal.kind}:${index}:${JSON.stringify(proposal)}`}
                proposal={proposal}
                onDone={() => answered(index)}
                onStatus={setStatus}
              />
            ))}
            {reply.choices.length > 0 && <Choices choices={reply.choices} onPick={(c) => void ask(c.send, c.label)} disabled={busy !== null} />}
            {reply.cards.length > 0 && (
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {reply.cards.map((card) => (
                  <li key={`${card.kind}:${card.id}`}>
                    <CardLink card={card} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

// Today's numbers: each tile asks the assistant its question (the answer shows the patients as cards).
function TodayTiles({ today, onAsk, disabled }: { today: Today; onAsk: (question: string) => void; disabled: boolean }) {
  const tiles = [
    { key: "room", n: today.room, text: "στην αίθουσα τώρα", tint: "bg-white" },
    { key: "pain", n: today.pain, text: "με πόνο στο σπίτι, να τον δείτε", tint: today.pain > 0 ? "bg-tab-pink" : "bg-white" },
    { key: "quiet", n: today.quiet, text: "χωρίς ασκήσεις 5+ μέρες", tint: today.quiet > 0 ? "bg-tab-yellow" : "bg-white" },
  ] as const;
  return (
    <ul aria-label="Σήμερα" className="grid gap-2 sm:grid-cols-3">
      {tiles.map((tile) => (
        <li key={tile.key}>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onAsk(TILE_QUESTIONS[tile.key])}
            className={cx(
              "flex min-h-[72px] w-full cursor-pointer items-center gap-3 rounded-md border-2 border-hairline px-4 py-2.5 text-left text-ink hover:border-action disabled:cursor-wait",
              tile.tint,
            )}
          >
            <span className="font-display text-[34px] leading-none">{tile.n}</span>
            <span className="text-[17px]">{tile.text}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Choices({ choices, onPick, disabled }: { choices: Choice[]; onPick: (choice: Choice) => void; disabled: boolean }) {
  return (
    <ul aria-label="Διαλέξτε" className="flex flex-wrap gap-2">
      {choices.map((choice) => (
        <li key={choice.send}>
          <button
            type="button"
            onClick={() => onPick(choice)}
            disabled={disabled}
            className={cx(small, "border-[3px] border-action bg-white text-action hover:bg-note-green")}
          >
            {choice.label}
          </button>
        </li>
      ))}
    </ul>
  );
}

const sets = (done: number, total: number) => `${done} από ${total} σετ`;

// Each card is a link to its page. Only facts from the records, in the patients list's own words.
export function CardLink({ card }: { card: Card }) {
  const box = "flex min-h-[72px] flex-col gap-0.5 rounded-md border-2 border-hairline px-3.5 py-2.5 no-underline text-ink hover:border-action hover:text-ink";
  if (card.kind === "patient") {
    return (
      <Link href={PAGES.patient(card.id) as Route} className={cx(box, card.unseenPain > 0 && "bg-tab-pink")}>
        <span className="text-[19px] font-bold">{card.label}</span>
        <span className="text-muted">{card.program?.title ?? "Χωρίς πρόγραμμα"}</span>
        <span>
          {card.program ? `${card.activeDays} από 7 μέρες` : ""}
          {card.unseenPain > 0 && card.latestPain ? ` · πόνος ${card.latestPain.pain}/10, δεν το είδατε` : ""}
        </span>
      </Link>
    );
  }
  if (card.kind === "template") {
    return (
      <Link href={PAGES.template(card.id) as Route} className={box}>
        <span className="text-[19px] font-bold">{card.name}</span>
        <span className="text-muted">
          {card.area ?? "Χωρίς περιοχή"} · {card.exercises} {card.exercises === 1 ? "άσκηση" : "ασκήσεις"}
        </span>
      </Link>
    );
  }
  return (
    <Link href={PAGES.home() as Route} className={box}>
      <span className="text-[19px] font-bold">{card.label}</span>
      <span className="text-muted">{card.title}</span>
      <span>{sets(card.done, card.total)}</span>
    </Link>
  );
}
