// «Ρωτήστε»: type or tap an example, see the answer with its cards, pick between two patients, and a page
// opens when the answer says so. The server call and Next's router are replaced. All patients are fictional.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const askAssistant = vi.fn();
vi.mock("@/app/lib/assistant/api", () => ({ askAssistant: (...args: unknown[]) => askAssistant(...args) }));
// The confirm card's actions are server-only code; plain functions stand in (ConfirmCard.test.tsx tests them).
const seeHomePain = vi.fn();
vi.mock("@/app/lib/home/actions", () => ({ seeHomePain: (...args: unknown[]) => seeHomePain(...args) }));
vi.mock("@/app/lib/board/actions", () => ({ finishCard: vi.fn() }));
vi.mock("@/app/lib/programs/actions", () => ({ newProgramLink: vi.fn() }));
vi.mock("@/app/lib/templates/actions", () => ({ archiveTemplate: vi.fn(), updateTemplate: vi.fn() }));

import { AssistantBar, HOME_SUGGESTIONS, STORAGE_KEY, SUGGESTIONS, TILE_QUESTIONS } from "@/app/components/assistant/AssistantBar";
import type { AskResponse } from "@/app/lib/assistant/api";
import { ApiError } from "@/app/lib/notes/api";
import { expectNoA11yViolations } from "@/app/test/axe";
import { useMemoryStorage } from "@/app/test/storage";

useMemoryStorage();

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const maria = (id: string, label: string, pain = 0) => ({
  kind: "patient" as const,
  id,
  label,
  program: { id: "p", title: "Γόνατο" },
  lastDay: "2026-12-01",
  activeDays: 4,
  latestPain: pain ? { pain, day: "2026-12-01" } : null,
  unseenPain: pain ? 1 : 0,
});
const reply = (r: Partial<AskResponse>): AskResponse => ({ say: "", cards: [], choices: [], proposals: [], navigate: null, seconds: 1, ...r });

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
});

describe("AssistantBar", () => {
  it("asks what was typed, shows the answer and the cards as links", async () => {
    askAssistant.mockResolvedValue(reply({ say: "Μία ασθενής έχει πόνο.", cards: [maria(A, "Μαρία Κ.", 8)] }));
    const { container } = render(<AssistantBar />);
    await userEvent.type(screen.getByRole("textbox", { name: "Ρωτήστε την εφαρμογή" }), "Ποιοι έχουν πόνο;");
    await userEvent.click(screen.getByRole("button", { name: "Ρωτήστε" }));

    expect(askAssistant).toHaveBeenCalledWith("Ποιοι έχουν πόνο;", []);
    expect(await screen.findByText("Μία ασθενής έχει πόνο.")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Μαρία Κ\./ });
    expect(link).toHaveAttribute("href", `/patients/${A}`);
    expect(link).toHaveTextContent("πόνος 8/10, δεν το είδατε");
    expect(push).not.toHaveBeenCalled();
    await expectNoA11yViolations(container);
  });

  it("an example button asks it at once", async () => {
    askAssistant.mockResolvedValue(reply({ say: "Κανείς." }));
    render(<AssistantBar />);
    await userEvent.click(screen.getByRole("button", { name: SUGGESTIONS[0] }));
    expect(askAssistant).toHaveBeenCalledWith(SUGGESTIONS[0], []);
  });

  it("two patients: a button each; the pick is sent with the history, and the page opens", async () => {
    askAssistant.mockResolvedValueOnce(
      reply({
        say: "Ποια Μαρία;",
        choices: [
          { label: "Μαρία Κ.", send: `Εννοώ τον/την «Μαρία Κ.» (${A}).` },
          { label: "Μαρία Λ.", send: `Εννοώ τον/την «Μαρία Λ.» (${B}).` },
        ],
      }),
    );
    askAssistant.mockResolvedValueOnce(reply({ say: "Άνοιξα τη σελίδα της.", navigate: `/patients/${B}` }));
    render(<AssistantBar />);
    await userEvent.type(screen.getByRole("textbox"), "Δείξε τη Μαρία");
    await userEvent.click(screen.getByRole("button", { name: "Ρωτήστε" }));
    await userEvent.click(await screen.findByRole("button", { name: "Μαρία Λ." }));

    expect(askAssistant).toHaveBeenLastCalledWith(`Εννοώ τον/την «Μαρία Λ.» (${B}).`, [
      { role: "user", text: "Δείξε τη Μαρία" },
      { role: "assistant", text: "Ποια Μαρία;" },
    ]);
    expect(push).toHaveBeenCalledWith(`/patients/${B}`);
    expect(screen.getByText("«Μαρία Λ.»")).toBeInTheDocument(); // the button's name, not the id
    expect(JSON.parse(sessionStorage.getItem(STORAGE_KEY)!).turns).toHaveLength(4);
  });

  it("shows the server's Greek error and keeps what was typed", async () => {
    askAssistant.mockRejectedValue(new ApiError("Πολλά αιτήματα μέσα σε ένα λεπτό."));
    render(<AssistantBar />);
    await userEvent.type(screen.getByRole("textbox"), "Ποιοι;");
    await userEvent.click(screen.getByRole("button", { name: "Ρωτήστε" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Πολλά αιτήματα");
    expect(screen.getByRole("textbox")).toHaveValue("Ποιοι;");
  });

  it("«Κλείσιμο» clears the answer and the conversation", async () => {
    askAssistant.mockResolvedValue(reply({ say: "Κανείς." }));
    render(<AssistantBar />);
    await userEvent.click(screen.getByRole("button", { name: SUGGESTIONS[1] }));
    await userEvent.click(await screen.findByRole("button", { name: "Κλείσιμο" }));
    expect(screen.queryByText("Κανείς.")).toBeNull();
    expect(JSON.parse(sessionStorage.getItem(STORAGE_KEY)!).turns).toEqual([]);
  });

  it("a proposed change shows as a card; «Ναι» runs it and the card is gone, also after a new page", async () => {
    askAssistant.mockResolvedValue(
      reply({ say: "Πατήστε «Ναι» στην κάρτα.", proposals: [{ kind: "see_pain", clinicId: "c1", patientId: A, label: "Μαρία Κ." }] }),
    );
    render(<AssistantBar />);
    await userEvent.type(screen.getByRole("textbox"), "Είδα τον πόνο της Μαρίας Κ.");
    await userEvent.click(screen.getByRole("button", { name: "Ρωτήστε" }));
    const card = await screen.findByRole("region", { name: "«Το είδα»: ο πόνος της/του «Μαρία Κ.»" });
    expect(seeHomePain).not.toHaveBeenCalled(); // nothing happens before «Ναι»

    await userEvent.click(within(card).getByRole("button", { name: "Ναι, το είδα" }));
    expect(seeHomePain).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("region", { name: /Το είδα/ })).toBeNull();
    expect(JSON.parse(sessionStorage.getItem(STORAGE_KEY)!).reply.proposals).toEqual([]);
  });

  it("«Όχι» removes the card and runs nothing", async () => {
    askAssistant.mockResolvedValue(reply({ proposals: [{ kind: "see_pain", clinicId: "c1", patientId: A, label: "Μαρία Κ." }] }));
    render(<AssistantBar />);
    await userEvent.click(screen.getByRole("button", { name: SUGGESTIONS[0] }));
    await userEvent.click(await screen.findByRole("button", { name: "Όχι" }));
    expect(screen.queryByRole("region", { name: /Το είδα/ })).toBeNull();
    expect(seeHomePain).not.toHaveBeenCalled();
  });
});

describe("AssistantBar on the home page (stage 4)", () => {
  it("asks what to do, shows today's numbers as tiles, and a tile asks its question", async () => {
    askAssistant.mockResolvedValue(reply({ say: "Δύο ασθενείς.", cards: [maria(A, "Μαρία Κ.", 8)] }));
    const { container } = render(<AssistantBar home={{ room: 3, pain: 2, quiet: 0 }} />);
    expect(screen.getByRole("heading", { name: "Τι θέλετε να κάνετε;" })).toBeInTheDocument();
    const today = screen.getByRole("list", { name: "Σήμερα" });
    expect(today).toHaveTextContent("3στην αίθουσα τώρα");
    await expectNoA11yViolations(container);

    await userEvent.click(within(today).getByRole("button", { name: /2\s*με πόνο στο σπίτι/ }));
    expect(askAssistant).toHaveBeenCalledWith(TILE_QUESTIONS.pain, []);
    expect(await screen.findByRole("link", { name: /Μαρία Κ\./ })).toBeInTheDocument();
    // the examples stay, even with an answer open
    for (const example of HOME_SUGGESTIONS) expect(screen.getByRole("button", { name: example })).toBeInTheDocument();
  });

  it("the slim bar keeps its own examples", () => {
    render(<AssistantBar />);
    expect(screen.queryByRole("list", { name: "Σήμερα" })).toBeNull();
    expect(screen.getByRole("button", { name: SUGGESTIONS[0] })).toBeInTheDocument();
  });
});
