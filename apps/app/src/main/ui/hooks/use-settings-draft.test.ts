import { describe, expect, it } from "bun:test";
import { rebaseDraft } from "./use-settings-draft";

const row = (id: string, address: string) => ({ id, address });

describe("rebaseDraft", () => {
  it("lays typed fields over the newest saved ones, inside groups too", () => {
    const initial = { name: "A", phone: "1", access: { a: "edit", b: "edit" } };
    expect(
      rebaseDraft(
        initial,
        { ...initial, name: "B", access: { a: "view", b: "edit" } },
        { ...initial, phone: "2", access: { a: "edit", b: "hidden" } },
      ),
    ).toEqual({ name: "B", phone: "2", access: { a: "view", b: "hidden" } });
  });

  it("merges rows by id: added, changed and removed on either side", () => {
    const initial = { rows: [row("1", "a"), row("2", "b"), row("3", "c")] };
    const draft = { rows: [row("1", "mine"), row("3", "c"), row("5", "new")] };
    const source = { rows: [row("1", "a"), row("2", "b"), row("4", "theirs")] };
    expect(rebaseDraft(initial, draft, source)).toEqual({
      rows: [row("1", "mine"), row("4", "theirs"), row("5", "new")],
    });
  });

  it("merges a plain list by its own text and keeps its order untouched", () => {
    expect(
      rebaseDraft(
        { phones: ["1", "2"] },
        { phones: ["1", "3"] },
        { phones: ["1", "2", "4"] },
      ),
    ).toEqual({ phones: ["1", "4", "3"] });
    expect(
      rebaseDraft(
        { phones: ["1", "2"] },
        { phones: ["2", "1"] },
        { phones: ["1", "2"] },
      ),
    ).toEqual({ phones: ["2", "1"] });
  });
});
