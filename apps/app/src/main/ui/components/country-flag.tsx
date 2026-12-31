import { useEffect, useState } from "react";
import { IndiaFlagIcon } from "@/ui/components/india-flag-icon";

type Flags = typeof import("@/ui/lib/country-flags");
let flags: Flags | null = null;

/** Loads every flag once. A failed load leaves the plain box and is tried
 *  again by the next flag that shows. */
export const loadFlags = () =>
  import("@/ui/lib/country-flags").then((loaded) => {
    flags = loaded;
  });

/** One country's flag. India's is part of the app; the others load the first
 *  time one is needed, into a box that already has the flag's size. */
export function CountryFlag({ iso }: { iso: string }) {
  const [, setReady] = useState(flags !== null);
  const india = iso === "IN";
  useEffect(() => {
    if (india || flags) return;
    let shown = true;
    loadFlags()
      .then(() => {
        if (shown) setReady(true);
      })
      .catch(() => undefined);
    return () => {
      shown = false;
    };
  }, [india]);
  if (india) return <IndiaFlagIcon />;
  const image = flags?.flagImage(iso);
  return image ? (
    <img className="country-flag" src={image} alt="" draggable={false} />
  ) : (
    <span className="country-flag" aria-hidden />
  );
}
