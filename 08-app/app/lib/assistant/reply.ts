// What «Ρωτήστε» (the assistant bar) gets back for one request.
// The AI writes only `say`, one or two short sentences. Everything else (cards, choice buttons, the page to
// open) is filled in by our own code while the tools run, from what the database returned under the
// physio's login, so a card can never show a patient or a number the AI made up.
// Stage 1 only reads and opens pages; nothing here changes data.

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

export type AssistantReply = {
  say: string;
  cards: Card[];
  choices: Choice[];
  navigate: string | null; // a path from PAGES, opened by the bar
};

export const MAX_CARDS = 8;
export const MAX_CHOICES = 5;

// Filled by the tools during one request; reply() builds the answer at the end.
export class Collector {
  private cards = new Map<string, Card>();
  private choices: Choice[] = [];
  private navigate: string | null = null;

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

  reply(say: string): AssistantReply {
    return { say: say.trim(), cards: [...this.cards.values()], choices: this.choices, navigate: this.navigate };
  }
}
