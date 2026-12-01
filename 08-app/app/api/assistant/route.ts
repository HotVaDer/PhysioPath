// POST /api/assistant: { message, history } → «Ρωτήστε»'s answer: one or two sentences, cards, choice
// buttons and maybe a page to open (lib/assistant/reply.ts). Owner or physio only, one counted AI call
// ("assistant", its own limits in use_ai). Nothing is saved or changed here: a change is only proposed, and
// the physio's «Ναι» on its card runs the page's own server action.
import * as z from "zod";

import { AssistantError, MAX_TEXT, MAX_TURNS, runAssistant } from "@/app/lib/assistant/run";
import { HttpError, countAiCall, readBody, requirePhysioApi, respond } from "@/app/lib/notes/http";

// Claude with effort low and a few tool rounds takes seconds; run.ts gives up at 30 s plus one retry.
export const maxDuration = 60;

const Body = z.object({
  message: z.string().trim().min(1, "Γράψτε ή πείτε τι θέλετε πρώτα.").max(MAX_TEXT, "Το μήνυμα είναι πολύ μεγάλο."),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(MAX_TEXT * 2) }))
    .max(MAX_TURNS * 2)
    .catch([]),
});

export async function POST(request: Request) {
  return respond(async () => {
    const { supabase, profile } = await requirePhysioApi();
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new HttpError(415, "Λάθος αίτημα.");
    let data: unknown;
    try {
      data = JSON.parse((await readBody(request, 50_000, "Το μήνυμα είναι πολύ μεγάλο.")).toString("utf8"));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, "Λάθος αίτημα.");
    }
    const body = Body.safeParse(data);
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? "Λάθος αίτημα.");
    await countAiCall(supabase, "assistant"); // only a valid request is counted
    return runAssistant(supabase, profile.clinic_id!, body.data.message, body.data.history);
  }, [AssistantError]);
}
