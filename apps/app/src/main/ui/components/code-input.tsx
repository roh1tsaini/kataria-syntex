import { Fragment, useRef, useState, type ComponentProps } from "react";
import {
  LOGIN_CODE_ALPHABET,
  LOGIN_CODE_LENGTH,
} from "@kataria-syntex/shared/auth-core";
import { cn } from "@/ui/lib/cn";
import "@/ui/styles/code.css";

/** Every code in the app is read, shown and typed four characters at a time. */
const GROUP = 4;
/** A longer code takes one box for each group, so it still fits on one line. */
const LONG_OVER = 12;

const chunk = <T,>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );

/** The positions of each group: 8 characters are two groups, 16 are four. */
const codeGroups = (length: number) =>
  chunk(
    Array.from({ length }, (_, index) => index),
    GROUP,
  );

/** The code as it is written down, for example `K7MP-4XRT`. */
export const dashedCode = (code: string) =>
  chunk([...code], GROUP)
    .map((group) => group.join(""))
    .join("-");

/** What a person typed or pasted, kept to the characters a code can hold, so
 *  small letters, spaces, dashes and look-alikes never block a code. */
function cleanCode(text: string, length: number): string {
  const allowed =
    length === LOGIN_CODE_LENGTH
      ? LOGIN_CODE_ALPHABET
      : "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  return [...text.toUpperCase()]
    .filter((char) => allowed.includes(char))
    .join("")
    .slice(0, length);
}

/**
 * The code field, always one line: one box for each character, in groups of
 * four with a dash between them. A long code has one box for each group. One real text field lies over the boxes, so the phone's
 * keyboard, one-time code autofill, paste and screen readers all work as in
 * any other field; the boxes only draw what it holds. `value` is the bare code.
 */
export function CodeInput({
  value,
  onCode,
  length = LOGIN_CODE_LENGTH,
  className,
  onFocus,
  onBlur,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange"> & {
  value: string;
  onCode: (code: string) => void;
  length?: number;
}) {
  const boxes = useRef<HTMLDivElement>(null);
  const [caret, setCaret] = useState<{ start: number; end: number } | null>(
    null,
  );
  const readCaret = (input: HTMLInputElement) =>
    setCaret({
      start: input.selectionStart ?? input.value.length,
      end: input.selectionEnd ?? input.value.length,
    });
  /** The text under the boxes is spaced differently, so a tap is matched to
   *  the place it landed on. */
  const placeCaret = (input: HTMLInputElement, x: number) => {
    const cells = [
      ...(boxes.current?.querySelectorAll<HTMLElement>("[data-cell]") ?? []),
    ];
    const hit = cells.findIndex(
      (cell) => x <= cell.getBoundingClientRect().right,
    );
    const at = Math.min(hit === -1 ? length : hit, input.value.length);
    input.setSelectionRange(at, at);
    readCaret(input);
  };
  const isActive = (index: number) =>
    caret !== null &&
    (caret.start === caret.end
      ? index === Math.min(caret.start, length - 1)
      : index >= caret.start && index < caret.end);
  return (
    <div
      className={cn("code-field", className)}
      data-invalid={props["aria-invalid"] === true || undefined}
      data-disabled={props.disabled || undefined}
      data-long={length > LONG_OVER || undefined}
    >
      <div ref={boxes} className="code-boxes" aria-hidden="true">
        {codeGroups(length).map((group, position) => (
          <Fragment key={group[0]}>
            {position > 0 && <span className="code-dash" />}
            <div
              className="code-group"
              data-active={group.some(isActive) || undefined}
            >
              {group.map((index) => (
                <span
                  key={index}
                  className="code-box"
                  data-cell
                  data-filled={index < value.length || undefined}
                  data-active={isActive(index) || undefined}
                  data-selected={
                    (isActive(index) && caret?.start !== caret?.end) ||
                    undefined
                  }
                  data-caret={
                    (caret !== null &&
                      caret.start === caret.end &&
                      index === caret.start) ||
                    undefined
                  }
                >
                  {value[index]}
                </span>
              ))}
            </div>
          </Fragment>
        ))}
      </div>
      <input
        type="text"
        inputMode="text"
        autoCapitalize="characters"
        autoComplete="one-time-code"
        autoCorrect="off"
        spellCheck={false}
        {...props}
        className="code-field-input"
        value={value}
        onChange={(event) => {
          const input = event.currentTarget;
          // Count the code characters before the caret, so cleaning the text
          // leaves the caret where the person was typing.
          const at = cleanCode(
            input.value.slice(0, input.selectionStart ?? input.value.length),
            length,
          ).length;
          const code = cleanCode(input.value, length);
          input.value = code;
          input.setSelectionRange(at, at);
          readCaret(input);
          onCode(code);
        }}
        onKeyDown={(event) => {
          // In a full code, typing replaces the box the caret is on. In an
          // unfinished one it adds the character that was missed.
          const input = event.currentTarget;
          const at = input.selectionStart ?? input.value.length;
          if (
            event.key.length === 1 &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            at === input.selectionEnd &&
            input.value.length === length &&
            at < length &&
            cleanCode(event.key, length)
          )
            input.setSelectionRange(at, at + 1);
        }}
        onSelect={(event) => readCaret(event.currentTarget)}
        onClick={(event) => {
          const input = event.currentTarget;
          // A double click or a drag selected something: keep it.
          if (input.selectionStart === input.selectionEnd && event.detail > 0)
            placeCaret(input, event.clientX);
        }}
        onFocus={(event) => {
          readCaret(event.currentTarget);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setCaret(null);
          onBlur?.(event);
        }}
      />
    </div>
  );
}

/** A code to read aloud or type elsewhere, on one line in the same groups. */
export function CodeText({
  code,
  className,
}: {
  /** With or without its dashes. */
  code: string;
  className?: string;
}) {
  const bare = code.replace(/-/g, "");
  return (
    <p
      className={cn("code-text", className)}
      data-long={bare.length > LONG_OVER || undefined}
    >
      <span className="code-text-line">
        {codeGroups(bare.length).map((group, index) => (
          <Fragment key={group[0]}>
            {index > 0 && <span className="code-text-dash">-</span>}
            {group.map((position) => bare[position]).join("")}
          </Fragment>
        ))}
      </span>
    </p>
  );
}
