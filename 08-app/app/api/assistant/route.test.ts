// POST /api/assistant: only a valid request is counted, and then the assistant runs. Login, counting and
// the assistant itself are replaced.
import { beforeEach, describe, expect, it, vi } from "vitest";

const countAiCall = vi.fn();
const runAssistant = vi.fn();
vi.mock("@/app/lib/notes/http", async (actual) => ({
  ...(await actual<typeof import("@/app/lib/notes/http")>()),
  requirePhysioApi: async () => ({ supabase: {}, profile: { role: "physio", clinic_id: "c1" } }),
  countAiCall: (...args: unknown[]) => countAiCall(...args),
}));
vi.mock("@/app/lib/assistant/run", () => ({
  AssistantError: class extends Error {},
  MAX_TEXT: 1000,
  MAX_TURNS: 6,
  runAssistant: (...args: unknown[]) => runAssistant(...args),
}));

const { POST } = await import("@/app/api/assistant/route");

const post = (body: unknown) =>
  POST(new Request("http://x/api/assistant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  runAssistant.mockResolvedValue({ say: "ok", cards: [], choices: [], proposals: [], navigate: null, seconds: 1 });
});

describe("POST /api/assistant", () => {
  it("counts one 'assistant' call and passes the message and history on", async () => {
    const history = [{ role: "user", text: "Ποιοι έχουν πόνο;" }, { role: "assistant", text: "Η Μαρία Κ." }];
    const response = await post({ message: "Δείξε τη", history });
    expect(response.status).toBe(200);
    expect(countAiCall).toHaveBeenCalledWith(expect.anything(), "assistant");
    expect(runAssistant).toHaveBeenCalledWith(expect.anything(), "c1", "Δείξε τη", history); // the clinic from the login
  });

  it("an empty or too long message is refused before counting", async () => {
    expect((await post({ message: "  " })).status).toBe(400);
    expect((await post({ message: "x".repeat(1001) })).status).toBe(400);
    expect(countAiCall).not.toHaveBeenCalled();
  });

  it("a broken history is dropped, not refused", async () => {
    await post({ message: "x", history: "nonsense" });
    expect(runAssistant).toHaveBeenCalledWith(expect.anything(), "c1", "x", []);
  });
});
