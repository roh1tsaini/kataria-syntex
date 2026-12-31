import { useMemo, type RefObject } from "react";
import { PHONE_COUNTRIES } from "@kataria-syntex/shared/phone";
import { CountryFlag } from "@/ui/components/country-flag";
import { Select, SelectContent, SelectItem } from "@/ui/components/ui/select";
import { countryName } from "@/ui/lib/country-name";

/** India first, then every country by name. */
const COUNTRIES = PHONE_COUNTRIES.map((country) => ({
  iso: country.iso,
  code: country.code,
  name: countryName(country.iso),
})).sort((a, b) =>
  a.iso === "IN" ? -1 : b.iso === "IN" ? 1 : a.name.localeCompare(b.name),
);

/** The country list of a phone field. Loaded on demand, so the select overlay
 *  stays off the sign-in first paint; `phone-field.tsx` keeps the button. */
export function CountryMenu({
  open,
  value,
  onOpenChange,
  onChoose,
  anchorRef,
  inputRef,
}: {
  open: boolean;
  value: string;
  onOpenChange: (open: boolean) => void;
  onChoose: (iso: string) => void;
  anchorRef: RefObject<HTMLButtonElement | null>;
  /** Typing goes on in the number once a country is chosen. */
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const options = useMemo(
    () =>
      COUNTRIES.map((country) => (
        <SelectItem key={country.iso} value={country.iso}>
          <CountryFlag iso={country.iso} />
          <span className="country-option-name">{country.name}</span>
          <span className="country-option-code">{`+${country.code}`}</span>
        </SelectItem>
      )),
    [],
  );
  return (
    <Select
      value={value}
      open={open}
      onOpenChange={onOpenChange}
      onValueChange={(next) => {
        if (next) onChoose(next);
      }}
      sheetTitle="Country"
      triggerRef={inputRef}
    >
      <SelectContent
        className="country-menu"
        anchor={anchorRef}
        finalFocus={inputRef}
      >
        {options}
      </SelectContent>
    </Select>
  );
}
