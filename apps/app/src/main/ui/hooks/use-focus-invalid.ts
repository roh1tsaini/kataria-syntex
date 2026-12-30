import { useCallback, useEffect, useRef, type FormEvent } from "react";
import { INVALID_CONTROL } from "@/ui/components/ui/row-sheet";

/** A refused submit brings the first field that needs fixing into view. */
export function useFocusInvalid() {
  const frame = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );
  return useCallback((event: FormEvent<HTMLElement>) => {
    const form = event.target;
    // Portal forms have their own validation and focus owner.
    if (
      !(form instanceof HTMLFormElement) ||
      !event.currentTarget.contains(form)
    )
      return;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    // Custom validation commits its inline errors after the submit handler.
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const invalid = Array.from(
        form.querySelectorAll<HTMLElement>(INVALID_CONTROL),
      ).find(
        (field) =>
          field.getClientRects().length &&
          !field.matches(":disabled, [aria-disabled=true]"),
      );
      invalid?.focus({ preventScroll: true });
      invalid?.scrollIntoView({
        block: "center",
        inline: "nearest",
        behavior: "instant",
      });
    });
  }, []);
}
