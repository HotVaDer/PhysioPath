import { describe, expect, it } from "vitest";

import { Collector, MAX_CARDS, MAX_CHOICES, type Card } from "@/app/lib/assistant/reply";

const template = (id: string): Card => ({ kind: "template", id, name: `Πρότυπο ${id}`, area: null, exercises: 3 });

describe("Collector", () => {
  it("keeps one card per thing, in the order found, and at most MAX_CARDS", () => {
    const out = new Collector();
    out.addCards([template("a"), template("b"), template("a")]);
    out.addCards(Array.from({ length: 20 }, (_, i) => template(`x${i}`)));
    const { cards } = out.reply("ok");
    expect(cards).toHaveLength(MAX_CARDS);
    expect(cards.slice(0, 2).map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("opens only pages from the list, with an id where the page needs one", () => {
    const out = new Collector();
    expect(out.open("patient")).toBeNull();
    expect(out.reply("").navigate).toBeNull();
    expect(out.open("patients")).toBe("/patients");
    expect(out.open("template", "t1")).toBe("/templates/t1/edit");
    expect(out.reply("").navigate).toBe("/templates/t1/edit");
  });

  it("keeps at most MAX_CHOICES buttons and trims what the AI said", () => {
    const out = new Collector();
    out.addChoices(Array.from({ length: 9 }, (_, i) => ({ label: `${i}`, send: `${i}` })));
    const reply = out.reply("  Βρήκα δύο.  ");
    expect(reply.choices).toHaveLength(MAX_CHOICES);
    expect(reply.say).toBe("Βρήκα δύο.");
  });
});
