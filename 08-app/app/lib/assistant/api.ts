// The browser's side of app/api/assistant. Errors come back as ApiError with a Greek message (lib/notes/api.ts).
import type { AssistantReply } from "@/app/lib/assistant/reply";
import { call } from "@/app/lib/notes/api";

export type Turn = { role: "user" | "assistant"; text: string };
export type AskResponse = AssistantReply & { seconds: number };

export const askAssistant = (message: string, history: Turn[]) =>
  call<AskResponse>("/api/assistant", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, history }),
  });
