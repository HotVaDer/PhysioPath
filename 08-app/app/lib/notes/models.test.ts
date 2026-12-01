// Which Claude writes what (2026-12-01): Opus for anything a patient follows at home, Sonnet where the program
// doesn't change and the physio checks the result first. Changing this needs a comparison on the test notes.
import { describe, expect, it } from "vitest";

import { MODELS } from "@/app/lib/notes/generate";

describe("MODELS", () => {
  it("keeps Opus for new programs and dictated templates", () => {
    expect(MODELS.program).toBe("claude-opus-5-5");
    expect(MODELS.template).toBe("claude-opus-5-5");
    expect(MODELS.templates).toBe("claude-opus-5-5");
  });

  it("uses Sonnet for the GeSY note alone and for a template's voice edit", () => {
    expect(MODELS.note).toBe("claude-sonnet-5-5");
    expect(MODELS.edit_template).toBe("claude-sonnet-5-5");
  });
});
