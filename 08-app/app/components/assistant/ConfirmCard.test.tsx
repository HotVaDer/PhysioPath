// A proposed change: what the card says (our words), and that «Ναι» sends the page's own action exactly the
// fields its page's form sends. The server actions are replaced. All patients are fictional.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  seeHomePain: vi.fn(),
  finishCard: vi.fn(),
  newProgramLink: vi.fn(),
  updateTemplate: vi.fn(),
  archiveTemplate: vi.fn(),
}));
vi.mock("@/app/lib/home/actions", () => ({ seeHomePain: actions.seeHomePain }));
vi.mock("@/app/lib/board/actions", () => ({ finishCard: actions.finishCard }));
vi.mock("@/app/lib/programs/actions", () => ({ newProgramLink: actions.newProgramLink }));
vi.mock("@/app/lib/templates/actions", () => ({ updateTemplate: actions.updateTemplate, archiveTemplate: actions.archiveTemplate }));

import { ConfirmCard, describe as words, formFor } from "@/app/components/assistant/ConfirmCard";
import type { Proposal } from "@/app/lib/assistant/reply";
import { expectNoA11yViolations } from "@/app/test/axe";

const A = "11111111-1111-4111-8111-111111111111";
const fields = (form: FormData) => Object.fromEntries(form.entries());

beforeEach(() => vi.clearAllMocks());

describe("ConfirmCard", () => {
  it("says what will happen, and «Ναι» sends «Το είδα» with the clinic and the patient", async () => {
    const onDone = vi.fn();
    const onStatus = vi.fn();
    const { container } = render(
      <ConfirmCard proposal={{ kind: "see_pain", clinicId: "c1", patientId: A, label: "Μαρία Κ." }} onDone={onDone} onStatus={onStatus} />,
    );
    expect(screen.getByText(/Η ροζ ένδειξη φεύγει/)).toBeInTheDocument();
    await expectNoA11yViolations(container);

    await userEvent.click(screen.getByRole("button", { name: "Ναι, το είδα" }));
    expect(fields(actions.seeHomePain.mock.calls[0][0])).toEqual({ clinicId: "c1", patientId: A });
    expect(onDone).toHaveBeenCalled();
    expect(onStatus).toHaveBeenCalledWith({ ok: true, text: expect.stringMatching(/Αποθήκευση/) });
  });

  it("a failed action says so; Next's redirect (the result page) is not a failure", async () => {
    const onStatus = vi.fn();
    const proposal: Proposal = { kind: "archive_template", clinicId: "c1", templateId: A, name: "Ώμος" };
    actions.archiveTemplate.mockRejectedValueOnce(Object.assign(new Error("x"), { digest: "NEXT_REDIRECT;replace;/templates" }));
    const { unmount } = render(<ConfirmCard proposal={proposal} onDone={vi.fn()} onStatus={onStatus} />);
    await userEvent.click(screen.getByRole("button", { name: "Ναι, αρχειοθέτηση" }));
    expect(onStatus).not.toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
    unmount();

    actions.archiveTemplate.mockRejectedValueOnce(new Error("network"));
    render(<ConfirmCard proposal={proposal} onDone={vi.fn()} onStatus={onStatus} />);
    await userEvent.click(screen.getByRole("button", { name: "Ναι, αρχειοθέτηση" }));
    expect(onStatus).toHaveBeenLastCalledWith({ ok: false, text: "Δεν έγινε. Δοκιμάστε ξανά." });
  });

  it("«Τέλος» answers in place: done, or someone else got there first", async () => {
    const onStatus = vi.fn();
    const proposal: Proposal = { kind: "finish_session", sessionId: A, label: "Γιώργος Π." };
    actions.finishCard.mockResolvedValueOnce({ ok: true });
    const { unmount } = render(<ConfirmCard proposal={proposal} onDone={vi.fn()} onStatus={onStatus} />);
    await userEvent.click(screen.getByRole("button", { name: "Ναι, τέλος" }));
    expect(actions.finishCard).toHaveBeenCalledWith(A);
    expect(onStatus).toHaveBeenLastCalledWith({ ok: true, text: "Έγινε: η κάρτα της/του «Γιώργος Π.» έκλεισε." });
    unmount();

    actions.finishCard.mockResolvedValueOnce({ ok: false, message: "Άλλαξε ήδη από κάποιον άλλον." });
    render(<ConfirmCard proposal={proposal} onDone={vi.fn()} onStatus={onStatus} />);
    await userEvent.click(screen.getByRole("button", { name: "Ναι, τέλος" }));
    expect(onStatus).toHaveBeenLastCalledWith({ ok: false, text: "Άλλαξε ήδη από κάποιον άλλον." });
  });

  it("«Όχι» runs nothing", async () => {
    const onDone = vi.fn();
    render(<ConfirmCard proposal={{ kind: "new_link", clinicId: "c1", programId: A, label: "Ελένη Σ.", title: "Γόνατο" }} onDone={onDone} onStatus={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Όχι" }));
    expect(onDone).toHaveBeenCalled();
    expect(actions.newProgramLink).not.toHaveBeenCalled();
  });
});

describe("what each action receives (the same fields as its page's form)", () => {
  it("new link, rename (with or without an area), archive", () => {
    expect(fields(formFor({ kind: "new_link", clinicId: "c1", programId: A, label: "x", title: "y" }))).toEqual({ clinicId: "c1", programId: A });
    expect(fields(formFor({ kind: "rename_template", clinicId: "c1", templateId: A, oldName: "a", name: "b", area: null }))).toEqual({
      clinicId: "c1",
      templateId: A,
      name: "b",
      area: "",
    });
    expect(fields(formFor({ kind: "archive_template", clinicId: "c1", templateId: A, name: "a" }))).toEqual({ clinicId: "c1", templateId: A });
  });

  it("the old link stops working: the card says so before «Ναι»", () => {
    expect(words({ kind: "new_link", clinicId: "c1", programId: A, label: "Ελένη Σ.", title: "Γόνατο" }).detail).toMatch(/σταματούν να δουλεύουν/);
  });
});
