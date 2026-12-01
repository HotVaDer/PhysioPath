// Which Claude writes what: Opus for every note and program until Sonnet has been compared on the test notes
// for «Ίδιο πρόγραμμα» and «Αλλαγή με φωνή» (planned 2026-12-01, kept on Opus for the 3 Dec demo).
import { describe, expect, it } from "vitest";

import { MODELS } from "@/app/lib/notes/generate";

describe("MODELS", () => {
  it("uses Opus for every mode until the comparison is done", () => {
    expect(Object.values(MODELS).every((model) => model === "claude-opus-5-5")).toBe(true);
  });
});
