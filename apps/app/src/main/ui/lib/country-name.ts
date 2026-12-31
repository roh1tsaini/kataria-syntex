const names = new Intl.DisplayNames(["en"], { type: "region" });

/** A country's everyday English name, such as `United Kingdom`. */
export const countryName = (iso: string): string => names.of(iso) ?? iso;
