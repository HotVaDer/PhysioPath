// One assistant request: the conversation sent to Claude, and what comes back. Claude is replaced.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({ toolRunner: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {}
  class RateLimitError extends APIError {}
  class APIConnectionError extends APIError {}
  class Anthropic {
    static APIError = APIError;
    static RateLimitError = RateLimitError;
    static APIConnectionError = APIConnectionError;
    beta = { messages: { toolRunner: sdk.toolRunner } };
  }
  return { default: Anthropic };
});
vi.mock("@/app/lib/assistant/tools", () => ({ assistantTools: () => [] }));

const { conversation, runAssistant, AssistantError, MAX_TURNS } = await import("@/app/lib/assistant/run");

const supabase = {} as never;
const text = (t: string) => ({ type: "text", text: t });

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  sdk.toolRunner.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("conversation", () => {
  it("starts with the physio, takes turns, and ends with the new message", () => {
    const messages = conversation(
      [
        { role: "assistant", text: "Γεια" },
        { role: "user", text: "Ποιοι έχουν πόνο;" },
        { role: "assistant", text: "Η Μαρία." },
        { role: "assistant", text: "Και ο Γιώργος." },
        { role: "user", text: "ξεχασμένο" },
      ],
      "  Δείξε τη Μαρία  ",
    );
    expect(messages).toEqual([
      { role: "user", content: "Ποιοι έχουν πόνο;" },
      { role: "assistant", content: "Και ο Γιώργος." },
      { role: "user", content: "Δείξε τη Μαρία" },
    ]);
  });

  it("sends only the last turns", () => {
    const long = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: `${i}` }) as const);
    expect(conversation(long, "x").length).toBeLessThanOrEqual(MAX_TURNS + 1);
  });
});

describe("runAssistant", () => {
  it("returns Claude's sentence, from Haiku with low effort and a cap on rounds", async () => {
    sdk.toolRunner.mockResolvedValue({ stop_reason: "end_turn", content: [text("Βρήκα"), text("δύο.")] });
    const reply = await runAssistant(supabase, "c1", "Ποιοι έχουν πόνο;");
    expect(reply).toMatchObject({ say: "Βρήκα δύο.", cards: [], choices: [], proposals: [], navigate: null });
    const params = sdk.toolRunner.mock.calls[0][0];
    expect(params.model).toBe("claude-haiku-5-5");
    expect(params.output_config.effort).toBe("low");
    expect(params.max_iterations).toBeGreaterThan(1);
    expect(params.fallbacks).toBeUndefined(); // Haiku has no server-side fallback
  });

  it("a refusal gets a plain sentence", async () => {
    sdk.toolRunner.mockResolvedValue({ stop_reason: "refusal", content: [] });
    expect((await runAssistant(supabase, "c1", "x")).say).toBe("Δεν μπορώ να βοηθήσω με αυτό εδώ.");
  });

  it("a run that never finished gets a plain sentence, not silence", async () => {
    sdk.toolRunner.mockResolvedValue({ stop_reason: "tool_use", content: [] });
    expect((await runAssistant(supabase, "c1", "x")).say).toMatch(/Δεν τα κατάφερα/);
  });

  it("no key, or an empty message: a Greek error, Claude isn't called", async () => {
    await expect(runAssistant(supabase, "c1", "   ")).rejects.toBeInstanceOf(AssistantError);
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    await expect(runAssistant(supabase, "c1", "x")).rejects.toThrow(/λείπει το κλειδί/);
    expect(sdk.toolRunner).not.toHaveBeenCalled();
  });
});
