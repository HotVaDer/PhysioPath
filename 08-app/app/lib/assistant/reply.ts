// What «Ρωτήστε» (the assistant bar) gets back for one request.
// The AI writes only `say`, one or two short sentences. Everything else (cards, choice buttons, the page to
// open) is filled in by our own code while the tools run, from what the database returned under the
// physio's login, so a card can never show a patient or a number the AI made up.
// The assistant never changes data itself. Stage 2: it may propose a change; the bar shows a card that says
// in our words (not the AI's) what will happen, and only the physio's «Ναι» runs it, through the same server
// action as the button on the page, with all its checks.

import type { PatientSummary } from "@/app/lib/home/progress";

// Pages the assistant may open, and nothing else (the AI picks a key, never a URL).
export const PAGES = {
  home: () => "/",
  patients: () => "/patients",
  patient: (id: string) => `/patients/${id}`,
  program: (id: string) => `/programs/${id}`,
  templates: () => "/templates",
  template: (id: string) => `/templates/${id}/edit`,
  new_session: () => "/notes/new",
  settings: () => "/settings",
} as const;
export type PageKey = keyof typeof PAGES;
export const PAGE_KEYS = Object.keys(PAGES) as [PageKey, ...PageKey[]];
export const NEEDS_ID: readonly PageKey[] = ["patient", "program", "template"];

export type PatientCard = { kind: "patient" } & PatientSummary;
export type TemplateCard = { kind: "template"; id: string; name: string; area: string | null; exercises: number };
export type SessionCard = { kind: "session"; id: string; programId: string; label: string; title: string; done: number; total: number };
export type Card = PatientCard | TemplateCard | SessionCard;

// A button that sends `send` back as the physio's next request (e.g. which of two «Μαρία»).
export type Choice = { label: string; send: string };

// A change waiting for the physio's «Ναι». Every field comes from the database (checked when proposed);
// clinicId is the clinic open when it was proposed, so the action refuses it if another one is open by then.
export type Proposal =
  | { kind: "see_pain"; clinicId: string; patientId: string; label: string }
  | { kind: "finish_session"; sessionId: string; label: string }
  | { kind: "new_link"; clinicId: string; programId: string; label: string; title: string }
  | { kind: "rename_template"; clinicId: string; templateId: string; oldName: string; name: string; area: string | null }
  | { kind: "archive_template"; clinicId: string; templateId: string; name: string };

export type AssistantReply = {
  say: string;
  cards: Card[];
  choices: Choice[];
  proposals: Proposal[];
  navigate: string | null; // a path from PAGES, opened by the bar
};

export const MAX_CARDS = 8;
export const MAX_CHOICES = 5;
export const MAX_PROPOSALS = 3;

const proposalKey = (p: Proposal) =>
  `${p.kind}:${"patientId" in p ? p.patientId : "sessionId" in p ? p.sessionId : "programId" in p ? p.programId : p.templateId}`;

// Filled by the tools during one request; reply() builds the answer at the end.
export class Collector {
  private cards = new Map<string, Card>();
  private choices: Choice[] = [];
  private proposals = new Map<string, Proposal>();
  private navigate: string | null = null;

  // One card per change (asking twice replaces it, e.g. a new name for the same template).
  propose(proposal: Proposal): boolean {
    const key = proposalKey(proposal);
    if (!this.proposals.has(key) && this.proposals.size >= MAX_PROPOSALS) return false;
    this.proposals.set(key, proposal);
    return true;
  }

  addCards(cards: Card[]) {
    for (const card of cards) {
      if (this.cards.size >= MAX_CARDS) return;
      this.cards.set(`${card.kind}:${card.id}`, card); // the same patient twice → one card
    }
  }

  addChoices(choices: Choice[]) {
    this.choices = [...this.choices, ...choices].slice(0, MAX_CHOICES);
  }

  open(page: PageKey, id?: string): string | null {
    if (NEEDS_ID.includes(page) && !id) return null;
    this.navigate = PAGES[page](id ?? "");
    return this.navigate;
  }

  // «Νέα συνεδρία» with what the physio said already filled in (app/notes/start). Saves nothing: the physio
  // still records, checks and approves.
  startSession(start: { patientId?: string; label?: string; templateId?: string; changes?: boolean; same?: boolean }): string {
    const q = new URLSearchParams();
    if (start.patientId) q.set("patient", start.patientId);
    else if (start.label) q.set("label", start.label);
    if (start.templateId && !start.same) q.set("template", start.templateId);
    if (start.changes && start.templateId && !start.same) q.set("changes", "1");
    if (start.same) q.set("same", "1");
    this.navigate = `/notes/start?${q}`;
    return this.navigate;
  }

  reply(say: string): AssistantReply {
    return {
      say: say.trim(),
      cards: [...this.cards.values()],
      choices: this.choices,
      proposals: [...this.proposals.values()],
      navigate: this.navigate,
    };
  }
}
