import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";
import { CircleAlert, Pencil, Trash2 } from "lucide-react";

import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";

/**
 * Controls that hold an error, in page order. A committed phone row marks its
 * Edit action with `data-row-invalid` instead of `aria-invalid`, so the action
 * keeps its normal look while still being where focus lands.
 */
export const INVALID_CONTROL =
  'input[aria-invalid="true"], textarea[aria-invalid="true"], select[aria-invalid="true"], button[aria-invalid="true"], [role="combobox"][aria-invalid="true"], [tabindex][aria-invalid="true"], [data-row-invalid="true"]';

/**
 * Marks a scrolling body with `data-more-above` and `data-more-below` while
 * part of it is hidden that way, so a hairline can show there is more.
 */
function trackHiddenContent(body: HTMLElement) {
  const update = () => {
    body.toggleAttribute("data-more-above", body.scrollTop > 1);
    body.toggleAttribute(
      "data-more-below",
      body.scrollTop + body.clientHeight < body.scrollHeight - 1,
    );
  };
  update();
  body.addEventListener("scroll", update, { passive: true });
  const size = new ResizeObserver(update);
  size.observe(body);
  for (const child of Array.from(body.children)) size.observe(child);
  return () => {
    body.removeEventListener("scroll", update);
    size.disconnect();
  };
}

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
  return Boolean(invalid);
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
  /** One short line under the title. */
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
  const bodyRef = useCallback((form: HTMLFormElement | null) => {
    formRef.current = form;
    return form ? trackHiddenContent(form) : undefined;
  }, []);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const phone = useFormFactor();
  const latest = useRef({ open, onOpenChange });
  const openedOnPhone = useRef<boolean | null>(null);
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        presentation="form"
        className={cn("row-sheet", className)}
        // Start at the title: a field would raise the phone keyboard over
        // half of the island before staff have read what it is for.
        initialFocus={titleRef}
      >
        <DialogHeader className="row-sheet-header">
          <DialogTitle ref={titleRef} tabIndex={-1}>
            {title}
          </DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form
          ref={bodyRef}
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
          <div className="row-sheet-fields ring-room">{children}</div>
        </form>
        <DialogFooter className="row-sheet-footer">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button type="submit" form={formId}>
            {submitLabel}
          </Button>
        </DialogFooter>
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
            {quantity.value}{" "}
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
          <Pencil aria-hidden />
          Edit
        </Button>
        {onRemove && (
          <Button
            type="button"
            variant="destructive"
            size="sm"
            aria-label={removeLabel}
            onClick={onRemove}
          >
            <Trash2 aria-hidden />
            Remove
          </Button>
        )}
      </div>
    </section>
  );
}
