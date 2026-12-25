import { describe, expect, test } from "bun:test";
import { ApiError } from "./api";
import { friendlyError } from "./errors";

describe("friendly error copy", () => {
  test("explains that the last active firm cannot be deleted", () => {
    expect(friendlyError(new ApiError(409, "last_company_delete"))).toBe(
      "Keep at least one active firm. Add another firm before deleting this one.",
    );
  });

  test("duplicate master names read as shared across every master list", () => {
    expect(friendlyError(new ApiError(409, "master_name_taken"))).toBe(
      "This name already exists in the master lists. Open that record or use another name.",
    );
  });

  test("keeps the duplicate color recipe message", () => {
    expect(friendlyError(new ApiError(409, "color_recipe_taken"))).toBe(
      "A recipe already uses this denier and color. Open it or choose another color.",
    );
  });

  test("asks to restore a binned denier or color before its recipe", () => {
    expect(friendlyError(new ApiError(409, "color_recipe_master_binned"))).toBe(
      "Restore the denier or color from the Recycle bin first, then restore this recipe.",
    );
  });
});
