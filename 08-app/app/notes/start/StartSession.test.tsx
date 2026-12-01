// «Νέα συνεδρία» from «Ρωτήστε»: the draft is filled with what was asked and the physio goes on to the right
// step; a note left half-way is never thrown away without asking. Next's router is replaced.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push }) }));

import { DraftProvider, STORAGE_KEY } from "@/app/lib/notes/DraftContext";
import { emptyDraft } from "@/app/lib/notes/draft";
import { nextStep, StartSession, type Start } from "@/app/notes/start/StartSession";
import { useMemoryStorage } from "@/app/test/storage";

useMemoryStorage();

const A = "11111111-1111-4111-8111-111111111111";
const T = "22222222-2222-4222-8222-222222222222";
const P = "33333333-3333-4333-8333-333333333333";
const C = "44444444-4444-4444-8444-444444444444";
const U = "55555555-5555-4555-8555-555555555555";
const program = { title: "Γόνατο", patient_first_name: null, next_appointment: null, exercises: [], after_exercises: [], avoid: [], contact_if: [], other: [] };
const stored = { programId: P, approvedAt: "2026-11-20T10:00:00Z", program };
const start = (s: Partial<Start>): Start => ({ patient: { id: A, label: "Μαρία Κ." }, stored, same: false, template: null, templateGone: false, ...s });
const draft = () => JSON.parse(sessionStorage.getItem(STORAGE_KEY)!);
const show = (s: Start) =>
  render(
    <DraftProvider clinicId={C} userId={U}>
      <StartSession start={s} />
    </DraftProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
});

describe("nextStep", () => {
  it("goes to the recording when what to record is known, else to «Ίδιο πρόγραμμα ή αλλαγή;»", () => {
    expect(nextStep(start({}))).toBe(`/notes/program?patient=${A}`);
    expect(nextStep(start({ same: true }))).toBe("/notes/record");
    expect(nextStep(start({ template: { id: T, name: "Γόνατο", asIs: true } }))).toBe("/notes/record");
    expect(nextStep(start({ stored: null }))).toBe("/notes/record");
    expect(nextStep(start({ patient: { id: null, label: "Νίκος" }, stored: null }))).toBe("/notes/record");
  });
});

describe("StartSession", () => {
  it("fills the draft with the patient and the template and goes on", async () => {
    show(start({ template: { id: T, name: "Γόνατο", asIs: false } }));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/notes/record"));
    expect(draft()).toMatchObject({ patient: { id: A, label: "Μαρία Κ." }, mode: "new", template: { id: T, name: "Γόνατο", asIs: false } });
  });

  it("«Ίδιο πρόγραμμα»: the stored program is the base", async () => {
    show(start({ same: true }));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/notes/record"));
    expect(draft()).toMatchObject({ mode: "same", base: { programId: P }, template: null });
  });

  it("a note left half-way: asks first, and keeps it if the physio goes back to it", async () => {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...emptyDraft, patient: { id: null, label: "Ελένη" }, transcript: "Γέφυρα 3x10", userId: U, clinicId: C }));
    show(start({}));
    expect(await screen.findByText(/δεν τελείωσε, για «Ελένη»/)).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Συνέχεια στην παλιά" }));
    expect(push).toHaveBeenCalledWith("/notes/record");
    expect(draft().transcript).toBe("Γέφυρα 3x10");
  });

  it("…or starts the new one when asked", async () => {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...emptyDraft, patient: { id: null, label: "Ελένη" }, transcript: "Γέφυρα", userId: U, clinicId: C }));
    show(start({}));
    await userEvent.click(await screen.findByRole("button", { name: /Νέα για «Μαρία Κ\.»/ }));
    expect(replace).toHaveBeenCalledWith(`/notes/program?patient=${A}`);
    await vi.waitFor(() => expect(draft()).toMatchObject({ patient: { id: A }, transcript: "" }));
  });
});
