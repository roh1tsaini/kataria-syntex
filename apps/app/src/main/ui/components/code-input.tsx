import type { ComponentProps } from "react";
import {
  formatLoginCode,
  LOGIN_CODE_ALPHABET,
  LOGIN_CODE_LENGTH,
  normalizeLoginCode,
} from "@kataria-syntex/shared/auth-core";
import { Input } from "./ui/input";
import { cn } from "@/ui/lib/cn";

/** Half the code, where the dash sits. */
const GROUP = LOGIN_CODE_LENGTH / 2;

/** What a person typed or pasted, kept to the code alphabet and length, so
 *  small letters, spaces, dashes and look-alikes never block a code. */
function cleanCode(text: string): string {
  return [...normalizeLoginCode(text)]
    .filter((char) => LOGIN_CODE_ALPHABET.includes(char))
    .join("")
    .slice(0, LOGIN_CODE_LENGTH);
}

const shownCode = (code: string) =>
  code.length > GROUP ? formatLoginCode(code) : code;

/**
 * The sign-in code box: capitals and digits shown in two groups of four, with
 * the phone's text keyboard and the browser's one-time code autofill. `value`
 * is the bare code; the dash exists only on screen.
 */
export function CodeInput({
  value,
  onCode,
  className,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange"> & {
  value: string;
  onCode: (code: string) => void;
}) {
  return (
    <Input
      inputMode="text"
      autoCapitalize="characters"
      autoComplete="one-time-code"
      autoCorrect="off"
      spellCheck={false}
      placeholder="XXXX-XXXX"
      {...props}
      value={shownCode(value)}
      onChange={(event) => {
        const input = event.currentTarget;
        // Count the code characters before the caret, so cleaning the text
        // leaves the caret where the person was typing.
        const ahead = cleanCode(
          input.value.slice(0, input.selectionStart ?? input.value.length),
        ).length;
        const code = cleanCode(input.value);
        input.value = shownCode(code);
        const caret = ahead + (ahead > GROUP ? 1 : 0);
        input.setSelectionRange(caret, caret);
        onCode(code);
      }}
      className={cn(
        "text-center font-mono text-(length:--text-section) tracking-(--tracking-code) slashed-zero",
        className,
      )}
    />
  );
}
