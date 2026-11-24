/**
 * Brand presets defined in src/app/brand.css. `ACTIVE_BRAND` is applied as
 * `data-brand` on <html>; switching it (and adding the matching CSS block)
 * re-skins the whole site.
 */
export const brands = {
  baseline: {
    /** Browser UI colour (`<meta name="theme-color">`); match `--brand-bg`, the header. */
    themeColor: "#f3efe6",
  },
} as const;

export type BrandName = keyof typeof brands;

export const ACTIVE_BRAND: BrandName = "baseline";
