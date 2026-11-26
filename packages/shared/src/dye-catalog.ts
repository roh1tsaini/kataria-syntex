export type DyeForm = "powder" | "liquid" | "grains";

export type DyeSuggestion = {
  name: string;
  /** Published swatch color such as `#a81f37`, or empty when none is known. */
  shade: string;
  /** Supplier product code such as `T032940117`, when known. */
  code?: string;
  /** Strength or concentration such as `200%`, `H/C` or `CONC`. */
  strength?: string;
  form?: DyeForm;
};
