// POST /api/transcribe: «Ρωτήστε» (?for=assistant) gets its own hint with the clinic's names; a session
// recording keeps the dictation hint. Login, counting and OpenAI are replaced.
import { beforeEach, describe, expect, it, vi } from "vitest";

const transcribeOpenAI = vi.fn();
vi.mock("@/app/lib/notes/http", async (actual) => ({
  ...(await actual<typeof import("@/app/lib/notes/http")>()),
  requirePhysioApi: async () => ({ supabase: {}, profile: { role: "physio", clinic_id: "c1" } }),
  countAiCall: vi.fn(),
}));
vi.mock("@/app/lib/notes/speech/openai", () => ({ transcribeOpenAI: (...args: unknown[]) => transcribeOpenAI(...args) }));
vi.mock("@/app/lib/assistant/speech-hint", () => ({ assistantHint: async () => "HINT WITH NAMES" }));

const { POST } = await import("@/app/api/transcribe/route");

const post = (path: string) =>
  POST(new Request(`http://x${path}`, { method: "POST", headers: { "content-type": "audio/webm" }, body: new Uint8Array([1, 2, 3]) }));

beforeEach(() => {
  vi.clearAllMocks();
  transcribeOpenAI.mockResolvedValue({ text: "Ποιοι έχουν πόνο;", seconds: 1 });
});

describe("POST /api/transcribe", () => {
  it("«Ρωτήστε»: the hint with the clinic's names", async () => {
    const response = await post("/api/transcribe?for=assistant");
    expect(response.status).toBe(200);
    expect(transcribeOpenAI).toHaveBeenCalledWith(expect.anything(), "HINT WITH NAMES");
  });

  it("a session recording: the usual dictation hint", async () => {
    await post("/api/transcribe");
    expect(transcribeOpenAI).toHaveBeenCalledWith(expect.anything(), undefined);
  });
});
