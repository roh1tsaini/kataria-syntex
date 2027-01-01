import type { ReactNode, Ref } from "react";
import { LoadingButton } from "./loading-button";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Field, FieldLabel } from "./ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/input-group";
import { BoxedNumber, type NumberParts } from "./heading-text";
import "./challan-number.css";

type Affixes = { head: string; tail: string };
type NumberInput = {
  value: string;
  refused: boolean;
  onChange: (value: string) => void;
  onAccept: () => void;
};

/** What a typed number changes, worded in whole printed numbers. */
export type ChallanNumberQuestion = {
  /** The number a saved challan has now. */
  from: string | null;
  to: string;
  /** The next number, when the typed one is higher. */
  next: string | null;
  /** The first free number after the typed one. */
  after: string;
  number: number;
};

/**
 * The challan number in a form's title on a PC: plain text that becomes a
 * field in place when pressed. The prefix and suffix stand still.
 */
export function ChallanNumberControl({
  parts,
  editing,
  disabled,
  input,
  buttonRef,
  inputRef,
  onOpen,
  onCancel,
}: {
  parts: NumberParts;
  editing: boolean;
  disabled: boolean;
  input: NumberInput;
  buttonRef: Ref<HTMLButtonElement>;
  inputRef: Ref<HTMLInputElement>;
  onOpen: () => void;
  onCancel: () => void;
}) {
  if (!editing)
    return (
      <button
        ref={buttonRef}
        type="button"
        className="number-title"
        aria-label="Change challan number"
        disabled={disabled}
        onClick={onOpen}
      >
        <BoxedNumber parts={parts} />
      </button>
    );
  return (
    <span
      className="number-title"
      data-editing="true"
      data-invalid={input.refused || undefined}
    >
      <BoxedNumber parts={parts}>
        <span className="number-field">
          <span aria-hidden>{input.value || "0"}</span>
          <input
            ref={inputRef}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- The person just pressed the number this field replaces.
            autoFocus
            aria-label="Challan number"
            aria-invalid={input.refused || undefined}
            autoComplete="off"
            inputMode="numeric"
            value={input.value}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => input.onChange(event.target.value)}
            onBlur={() => {
              if (!input.refused) input.onAccept();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") input.onAccept();
              else if (event.key === "Escape") onCancel();
              else return;
              event.preventDefault();
              event.stopPropagation();
            }}
          />
        </span>
      </BoxedNumber>
    </span>
  );
}

/** A printed number never breaks at its hyphen. */
const Whole = ({ children }: { children: ReactNode }) => (
  <span className="whitespace-nowrap">{children}</span>
);

/**
 * The one small popup of a challan number: the field on a phone, then the
 * question a typed number asks, on any screen. The two never stack.
 */
export function ChallanNumberDialog({
  field,
  affixes,
  input,
  checking,
  question,
  inputRef,
  onCancelField,
  onCancelQuestion,
  onAnswer,
}: {
  field: { value: string; refused: boolean } | null;
  affixes: Affixes;
  input: NumberInput;
  checking: boolean;
  question: ChallanNumberQuestion | null;
  inputRef: Ref<HTMLInputElement>;
  onCancelField: () => void;
  onCancelQuestion: () => void;
  onAnswer: (continues: boolean) => void;
}) {
  if (!field && !question) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        if (question) onCancelQuestion();
        else onCancelField();
      }}
    >
      <DialogContent
        presentation="form"
        className="max-w-md"
        // The hook hands the focus back to the number.
        finalFocus={false}
        initialFocus={
          question ? undefined : (inputRef as React.RefObject<HTMLInputElement>)
        }
      >
        {question ? (
          <>
            <DialogHeader>
              <DialogTitle>
                {question.from ? (
                  <>
                    Change <Whole>{question.from}</Whole> to{" "}
                    <Whole>{question.to}?</Whole>
                  </>
                ) : (
                  <>
                    <Whole>{question.to}</Whole> skips ahead
                  </>
                )}
              </DialogTitle>
              <DialogDescription>
                {question.from && (
                  <>
                    Printed copies keep <Whole>{question.from}.</Whole>{" "}
                  </>
                )}
                {question.next && (
                  <>
                    The next number is <Whole>{question.next}.</Whole>
                  </>
                )}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  question.next ? onAnswer(false) : onCancelQuestion()
                }
              >
                {question.next ? "Only this challan" : "Cancel"}
              </Button>
              <Button
                type="button"
                onClick={() => onAnswer(question.next !== null)}
              >
                {question.next ? (
                  <span>
                    Continue from <Whole>{question.after}</Whole>
                  </span>
                ) : (
                  "Change number"
                )}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              event.stopPropagation();
              input.onAccept();
            }}
          >
            <DialogHeader>
              <DialogTitle>Challan number</DialogTitle>
            </DialogHeader>
            <Field>
              <FieldLabel htmlFor="challan-number" className="sr-only">
                Challan number
              </FieldLabel>
              <InputGroup className="number-group">
                {affixes.head && (
                  <InputGroupAddon>{affixes.head}</InputGroupAddon>
                )}
                <InputGroupInput
                  ref={inputRef}
                  id="challan-number"
                  inputMode="numeric"
                  enterKeyHint="done"
                  autoComplete="off"
                  aria-invalid={input.refused || undefined}
                  value={input.value}
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => input.onChange(event.target.value)}
                />
                {affixes.tail && (
                  <InputGroupAddon align="inline-end">
                    {affixes.tail}
                  </InputGroupAddon>
                )}
              </InputGroup>
            </Field>
            <DialogFooter>
              <LoadingButton type="submit" loading={checking}>
                Done
              </LoadingButton>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
