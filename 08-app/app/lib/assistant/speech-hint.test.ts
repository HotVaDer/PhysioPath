// What speech-to-text is told to expect for «Ρωτήστε»: the usual requests, then the clinic's names, kept short.
import { describe, expect, it } from "vitest";

import { buildAssistantHint, MAX_HINT } from "@/app/lib/assistant/speech-hint";

describe("buildAssistantHint", () => {
  it("names the usual requests, the patients and the templates", () => {
    const hint = buildAssistantHint(["Ανδρέας Μ.", "Ελένη Σ."], ["Γόνατο μετά ACL"]);
    expect(hint).toMatch(/Ποιοι έχουν πόνο;/);
    expect(hint).toMatch(/Ασθενείς: Ανδρέας Μ\., Ελένη Σ\./);
    expect(hint).toMatch(/Πρότυπα: Γόνατο μετά ACL\./);
  });

  it("no names yet: just the requests", () => {
    expect(buildAssistantHint([], [])).not.toMatch(/Ασθενείς:|Πρότυπα:/);
  });

  it("too many names: stays under the limit, keeping the newest patients and the most used templates", () => {
    const patients = Array.from({ length: 60 }, (_, i) => `Ασθενής ${i}`);
    const templates = Array.from({ length: 30 }, (_, i) => `Πρότυπο ${i}`);
    const hint = buildAssistantHint(patients, templates);
    expect(hint.length).toBeLessThanOrEqual(MAX_HINT);
    expect(hint).toMatch(/Ασθενής 0,/);
    expect(hint).toMatch(/Πρότυπο 0/);
    expect(hint).not.toMatch(/Ασθενής 59/);
  });
});
