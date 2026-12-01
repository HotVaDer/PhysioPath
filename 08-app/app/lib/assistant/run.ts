// One request to «Ρωτήστε»: Claude picks tools (tools.ts), the SDK's tool runner runs them and loops until
// Claude answers. The tools fill the Collector with what the physio sees; Claude writes the sentence.
// Server only: this file uses the API key, which must never reach the browser.
import "server-only";

import Anthropic from "@anthropic-ai/sdk";

import { ASSISTANT_PROMPT } from "@/app/lib/assistant/prompt";
import { Collector, type AssistantReply } from "@/app/lib/assistant/reply";
import { assistantTools } from "@/app/lib/assistant/tools";
import type { Supabase } from "@/app/lib/supabase/server";

// Haiku (decided 2026-12-01): finding and opening things is a simple job, the cards come from the database
// (not from the AI), and the physio is waiting; about 40× cheaper than Opus and faster. Effort low.
// If the golden requests (golden.test.ts) start failing, try "claude-sonnet-5-5" here.
export const MODEL = "claude-haiku-5-5";
// Each round is one call to Claude: e.g. find a patient → read their diary → open their page → answer.
export const MAX_ROUNDS = 6;
export const MAX_TURNS = 6; // earlier messages sent along, so «και τη Μαρία;» makes sense
export const MAX_TEXT = 1000;

// The message is shown to the physio, so it is in Greek. Details go to the server log.
export class AssistantError extends Error {}

export type Turn = { role: "user" | "assistant"; text: string };

// The earlier conversation as Claude reads it: plain text only (the cards were shown, not repeated), the
// last MAX_TURNS, starting with the physio and taking turns, then the new message.
export function conversation(history: Turn[], message: string): Anthropic.Beta.BetaMessageParam[] {
  const turns: Turn[] = [];
  for (const turn of history.slice(-MAX_TURNS)) {
    const text = turn.text.trim().slice(0, MAX_TEXT);
    if (!text) continue;
    if (turns.length === 0 && turn.role !== "user") continue;
    if (turns.at(-1)?.role === turn.role) turns[turns.length - 1] = { role: turn.role, text };
    else turns.push({ role: turn.role, text });
  }
  if (turns.at(-1)?.role === "user") turns.pop(); // the new message is the physio's turn
  return [...turns, { role: "user" as const, text: message.trim().slice(0, MAX_TEXT) }].map((t) => ({ role: t.role, content: t.text }));
}

const NOTHING = "Δεν τα κατάφερα αυτή τη φορά. Πείτε το με άλλα λόγια ή ανοίξτε τη σελίδα από πάνω.";

let client: Anthropic | undefined;

// clinicId: the clinic open now, from the login (never from the browser), put on every proposed change.
export async function runAssistant(
  supabase: Supabase,
  clinicId: string,
  message: string,
  history: Turn[] = [],
): Promise<AssistantReply & { seconds: number }> {
  if (!message.trim()) throw new AssistantError("Γράψτε ή πείτε τι θέλετε πρώτα.");
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("assistant: ANTHROPIC_API_KEY is not set");
    throw new AssistantError("Η εφαρμογή δεν είναι ρυθμισμένη ακόμα (λείπει το κλειδί του Claude).");
  }
  client ??= new Anthropic({ timeout: 30_000, maxRetries: 1 });

  const out = new Collector();
  const started = performance.now();
  let final;
  try {
    final = await client.beta.messages.toolRunner({
      model: MODEL,
      max_tokens: 4000,
      output_config: { effort: "low" },
      // No server-side fallback: Haiku doesn't have one. A refusal ends with a plain sentence (below).
      system: ASSISTANT_PROMPT,
      tools: assistantTools(supabase, out, clinicId),
      messages: conversation(history, message),
      max_iterations: MAX_ROUNDS,
    });
  } catch (error) {
    console.error("assistant:", error instanceof Error ? error.message : error);
    if (error instanceof Anthropic.RateLimitError)
      throw new AssistantError("Πολλά αιτήματα αυτή τη στιγμή. Περιμένετε ένα λεπτό και δοκιμάστε ξανά.");
    if (error instanceof Anthropic.APIConnectionError)
      throw new AssistantError("Δεν απάντησε η υπηρεσία. Δοκιμάστε ξανά σε λίγο.");
    if (error instanceof Anthropic.APIError) throw new AssistantError("Κάτι πήγε στραβά. Δοκιμάστε ξανά.");
    throw error;
  }

  const seconds = Math.round((performance.now() - started) / 100) / 10;
  if (final.stop_reason === "refusal") return { ...out.reply("Δεν μπορώ να βοηθήσω με αυτό εδώ."), seconds };
  // Still asking for tools after MAX_ROUNDS, or cut off: show what was found, with a plain sentence.
  const said = final.stop_reason === "end_turn"
    ? final.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join(" ").trim()
    : "";
  return { ...out.reply(said || NOTHING), seconds };
}
