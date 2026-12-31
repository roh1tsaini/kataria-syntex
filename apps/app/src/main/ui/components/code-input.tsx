import { Fragment, useRef, useState, type ComponentProps } from "react";
import {
  LOGIN_CODE_ALPHABET,
  LOGIN_CODE_LENGTH,
} from "@kataria-syntex/shared/auth-core";
import { cn } from "@/ui/lib/cn";
import "@/ui/styles/code.css";

/** Every code in the app is read, shown and typed four characters at a time. */
const GROUP = 4;
/** A long code wraps into rows of two groups, so its boxes stay a full size. */
const WRAP_OVER = 12;

const chunk = <T,>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );

/** Rows of groups of positions: 8 is one row of two, 16 is two rows of two. */
const codeRows = (length: number) => {
  const groups = chunk(
    Array.from({ length }, (_, index) => index),
    GROUP,
  );
  return length > WRAP_OVER ? chunk(groups, 2) : [groups];
};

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
 * The code field: one box for each character, in groups of four with a dash
 * between them. One real text field lies over the boxes, so the phone's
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
  /** The boxes wrap and the text under them does not, so a tap is matched to
   *  the box it landed on. */
  const placeCaret = (input: HTMLInputElement, x: number, y: number) => {
    const cells = [
      ...(boxes.current?.querySelectorAll<HTMLElement>("[data-cell]") ?? []),
    ];
    const hit = cells.findIndex((cell) => {
      const box = cell.getBoundingClientRect();
      return x <= box.right && y <= box.bottom;
    });
    const at = Math.min(hit === -1 ? length : hit, input.value.length);
    input.setSelectionRange(at, at);
    readCaret(input);
  };
  const rows = codeRows(length);
  return (
    <div
      className={cn("code-field", className)}
      data-invalid={props["aria-invalid"] === true || undefined}
      data-disabled={props.disabled || undefined}
    >
      <div ref={boxes} className="code-boxes" aria-hidden="true">
        {rows.map((groups, row) => (
          <div key={row} className="code-row">
            {groups.map((group, position) => (
              <Fragment key={group[0]}>
                {position > 0 && <span className="code-dash" />}
                <div className="code-group">
                  {group.map((index) => (
                    <span
                      key={index}
                      className="code-box"
                      data-cell
                      data-filled={index < value.length || undefined}
                      data-active={
                        (caret !== null &&
                          (caret.start === caret.end
                            ? index === Math.min(caret.start, length - 1)
                            : index >= caret.start && index < caret.end)) ||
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
            placeCaret(input, event.clientX, event.clientY);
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

/** A code to read aloud or type elsewhere, laid out like the boxes it goes in. */
export function CodeText({
  code,
  className,
}: {
  /** With or without its dashes. */
  code: string;
  className?: string;
}) {
  const bare = code.replace(/-/g, "");
  const rows = codeRows(bare.length);
  return (
    <p className={cn("code-text", className)}>
      {rows.map((groups, row) => (
        <span key={row} className="code-text-row">
          {groups.map((group, index) => (
            <span key={group[0]}>
              {/* A dash that ends a row is there to be copied, not seen. */}
              {(row > 0 || index > 0) && (
                <span className={index > 0 ? "code-text-dash" : "sr-only"}>
                  -
                </span>
              )}
              {group.map((position) => bare[position]).join("")}
            </span>
          ))}
        </span>
      ))}
    </p>
  );
}
