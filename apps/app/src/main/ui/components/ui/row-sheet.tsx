import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CircleAlert, PencilLine, Trash } from "lucide-react";

import { hapticError } from "@/lib/platform";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
} from "@/ui/components/ui/dialog";
import { SheetTopBar } from "@/ui/components/ui/sheet-top-bar";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";

/**
 * Controls that hold an error, in page order. A committed phone row marks its
 * Edit action with `data-row-invalid` instead of `aria-invalid`, so the action
 * keeps its normal look while still being where focus lands.
 */
export const INVALID_CONTROL =
  'input[aria-invalid="true"], textarea[aria-invalid="true"], select[aria-invalid="true"], button[aria-invalid="true"], [role="combobox"][aria-invalid="true"], [tabindex][aria-invalid="true"], [data-row-invalid="true"]';

/** Focus and reveal the first visible, enabled invalid control in `root`. */
export function focusFirstInvalid(root: HTMLElement | null) {
  const invalid = Array.from(
    root?.querySelectorAll<HTMLElement>(INVALID_CONTROL) ?? [],
  ).find(
    (field) =>
      field.getClientRects().length > 0 &&
      !field.matches(":disabled, [aria-disabled=true]"),
  );
  invalid?.focus({ preventScroll: true });
  invalid?.scrollIntoView({ block: "center", behavior: "instant" });
  if (invalid) hapticError();
  return Boolean(invalid);
}

/**
 * Every editable value in the row's form, as one comparable string. The draft
 * belongs to the caller, so comparing a snapshot taken when the island opened
 * with one taken on a backdrop tap is how this sheet knows a tap would throw
 * typed weights away.
 */
function formSnapshot(root: HTMLFormElement | null): string {
  if (!root) return "";
  const values: string[] = [];
  for (const control of root.elements) {
    if (control instanceof HTMLInputElement) {
      values.push(
        control.type === "checkbox" || control.type === "radio"
          ? `${control.name}:${control.checked ? "1" : "0"}`
          : `${control.name}:${control.value}`,
      );
    } else if (
      control instanceof HTMLSelectElement ||
      control instanceof HTMLTextAreaElement
    ) {
      values.push(`${control.name}:${control.value}`);
    } else if (
      control instanceof HTMLButtonElement &&
      control.matches(
        '[role="combobox"], [data-slot="select-trigger"], [data-slot="input-group-control"]',
      )
    ) {
      values.push(`${control.id}:${control.textContent?.trim() ?? ""}`);
    }
  }
  return values.join("|");
}

/**
 * Adds or edits one row of a multi-row work form in the phone bottom island.
 * The draft lives with the caller: Cancel, Close and Escape discard it, and
 * Add or Save commits it only when `onSubmit` accepts it. Field choices inside
 * the island morph in place and return here.
 */
export function RowSheetDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  onSubmit,
  children,
  className,
}: {
  open: boolean;
  /** Closing without submitting discards the draft. */
  onOpenChange: (open: boolean) => void;
  /** Names the row and the action, such as "Add item" or "Edit item 2". */
  title: string;
  /** One short line above the fields. */
  description?: ReactNode;
  /** "Add item" for a new row, "Save changes" for an existing one. */
  submitLabel: string;
  /**
   * Validates and commits the draft. Return `true` to close; return `false`
   * after rendering inline errors and the first invalid field gets focus.
   */
  onSubmit: () => boolean;
  children: ReactNode;
  className?: string;
}) {
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const phone = useFormFactor();
  const latest = useRef({ open, onOpenChange });
  const openedOnPhone = useRef<boolean | null>(null);
  // The draft as it looked when the island opened, and whether a backdrop tap
  // has already asked once about throwing it away.
  const openedSnapshot = useRef<string | null>(null);
  const openedTitle = useRef("");
  const [discardPending, setDiscardPending] = useState(false);

  useLayoutEffect(() => {
    if (!open) {
      openedSnapshot.current = null;
      openedTitle.current = "";
      setDiscardPending(false);
      return;
    }
    // The snapshot belongs to the record, not to the island: Add item can
    // become Edit item 3 while the island stays open, so a new title starts
    // from its own baseline instead of judging one row against another draft.
    if (title !== openedTitle.current) {
      openedTitle.current = title;
      setDiscardPending(false);
    }
    openedSnapshot.current = formSnapshot(formRef.current);
  }, [open, title]);

  useEffect(() => {
    if (!discardPending) return;
    // A prompt that outlives the moment reads as an error. It clears itself,
    // and the next backdrop tap asks again from a clean slate.
    const timer = setTimeout(() => setDiscardPending(false), 4000);
    return () => clearTimeout(timer);
  }, [discardPending]);

  /**
   * A backdrop tap is the one dismissal that needs no aim and no confirmation,
   * so it never discards typed weights on the first tap: the island asks once,
   * inline, and the second tap agrees. The X, Cancel and Escape stay immediate
   * because those are deliberate.
   */
  const handleOpenChange = useCallback(
    (
      next: boolean,
      details?: { reason?: string; cancel?: () => void },
    ): void => {
      if (
        next ||
        details?.reason !== "outside-press" ||
        discardPending ||
        openedSnapshot.current === null ||
        formSnapshot(formRef.current) === openedSnapshot.current
      ) {
        setDiscardPending(false);
        onOpenChange(next);
        return;
      }
      details.cancel?.();
      setDiscardPending(true);
    },
    [discardPending, onOpenChange],
  );
  useLayoutEffect(() => {
    latest.current = { open, onOpenChange };
  });

  // The draft belongs to one layout. When the window crosses the phone
  // breakpoint the wide form shows rows inline, so drop the island's draft
  // instead of leaving it to reappear later.
  useEffect(() => {
    if (!open) {
      openedOnPhone.current = null;
      return;
    }
    if (openedOnPhone.current === null) openedOnPhone.current = phone;
    else if (openedOnPhone.current !== phone)
      latest.current.onOpenChange(false);
  }, [open, phone]);
  // Forms render the island only on phone; unmounting it also drops the draft.
  useEffect(
    () => () => {
      if (latest.current.open) latest.current.onOpenChange(false);
    },
    [],
  );

  // Enter walks the row's fields in page order, so staff type a box's gross
  // weight and land on its cones without reaching for the next field.
  useEnterToNext(formRef);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        presentation="form"
        showCloseButton={false}
        className={cn("row-sheet", className)}
        // Start at the title: a field would raise the phone keyboard over
        // half of the island before staff have read what it is for.
        initialFocus={titleRef}
      >
        <SheetTopBar
          title={title}
          titleRef={titleRef}
          // The one inline answer a backdrop tap gets: tap again to agree.
          hint={discardPending ? "Tap again to discard" : undefined}
          back={{ label: "Cancel", onClick: () => onOpenChange(false) }}
          action={{ label: submitLabel, form: formId }}
        />
        <form
          ref={formRef}
          id={formId}
          noValidate
          className="row-sheet-body"
          onSubmit={(event) => {
            event.preventDefault();
            // The island renders inside the page form in the React tree.
            event.stopPropagation();
            if (onSubmit()) {
              onOpenChange(false);
              return;
            }
            requestAnimationFrame(() => focusFirstInvalid(formRef.current));
          }}
        >
          {description && (
            <DialogDescription className="row-sheet-intro">
              {description}
            </DialogDescription>
          )}
          <div className="row-sheet-fields ring-room">{children}</div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A committed row on a phone work form: what it is, its key facts, any
 * problem to fix, and Edit (which reopens `RowSheetDialog`) and Remove.
 */
export function RowSummaryCard({
  title,
  status,
  quantity,
  facts,
  emptyText = "No details yet",
  error,
  editLabel,
  onEdit,
  removeLabel,
  onRemove,
  label,
}: {
  /** Row position, such as "Item 1" or "Portion 2". */
  title: string;
  /** A short state beside the title, such as a status badge. */
  status?: ReactNode;
  /** The row's main amount, aligned to the right; the unit reads quieter. */
  quantity?: { value: string; unit: string } | null;
  /** Key facts joined with middle dots; empty entries are skipped. */
  facts: readonly (string | null | undefined | false)[];
  /** Shown when the row has no facts yet. */
  emptyText?: string;
  /** The first problem to fix before the page can save. */
  error?: string;
  /** Accessible name of Edit, such as "Edit item 1". */
  editLabel: string;
  onEdit: () => void;
  /** Accessible name of Remove, such as "Remove item 1". */
  removeLabel?: string;
  /** Omit when the row cannot be removed. */
  onRemove?: () => void;
  /** Region name; defaults to `title`. */
  label?: string;
}) {
  const errorId = useId();
  const line = facts.filter(Boolean).join(" · ");
  return (
    <section
      className="ui-surface row-summary"
      aria-label={label ?? title}
      data-invalid={error ? true : undefined}
    >
      <div className="row-summary-head">
        <h3 className="row-summary-title">
          <span>{title}</span>
          {status}
        </h3>
        {quantity && (
          <span className="row-summary-quantity">
            {`${quantity.value} `}
            <span className="row-summary-unit">{quantity.unit}</span>
          </span>
        )}
      </div>
      <p className="row-summary-facts">{line || emptyText}</p>
      {error && (
        <p id={errorId} className="row-summary-error">
          <CircleAlert aria-hidden />
          {error}
        </p>
      )}
      <div className="row-summary-actions">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-label={editLabel}
          data-row-invalid={error ? "true" : undefined}
          aria-describedby={error ? errorId : undefined}
          onClick={onEdit}
        >
          <PencilLine aria-hidden />
          Edit
        </Button>
        {onRemove && (
          <Button
            type="button"
            variant="destructive"
            size="sm"
            aria-label={removeLabel}
            onClick={async (event) => {
              await animateRowRemoval(
                event.currentTarget.closest<HTMLElement>(".row-summary"),
              );
              onRemove();
            }}
          >
            <Trash aria-hidden />
            Remove
          </Button>
        )}
      </div>
    </section>
  );
}
