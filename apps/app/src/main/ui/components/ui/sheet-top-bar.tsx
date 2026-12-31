import { HeadingText } from "@/ui/components/heading-text";
import { type ReactNode, type Ref } from "react";
import { Check } from "lucide-react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";

import { BackButton, CloseButton } from "@/ui/components/icon-button";
import { LoadingButton } from "@/ui/components/loading-button";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { cn } from "@/ui/lib/cn";

/**
 * The sheet's primary action in the top bar. A `form` keeps the Tick a real
 * submit button, so validation and Enter still run the form.
 */
type SheetTopBarAction = {
  /** The footer button's label: the circle's accessible name and tooltip. */
  label: string;
  onClick?: () => void;
  form?: string;
  /** Shows the app spinner inside the circle while the action runs. */
  loading?: boolean;
  disabled?: boolean;
  /** Filled destructive for a final destructive confirmation. */
  variant?: "default" | "destructive-solid";
};

/**
 * Pinned top bar of a phone popup: circular X, a title up to two lines,
 * circular Tick.
 * Phone popups keep their actions here instead of a bottom footer, so the
 * buttons never sit under the soft keyboard or the thumb holding the phone.
 * Wide layouts keep their own header and footer and do not render this.
 *
 * The bar spans its island edge to edge with a `--border` hairline under it
 * and stays put while the fields scroll. It is a plain header: the island
 * moves only with its own open and close motion, never with a gesture on the
 * bar.
 */
const TITLE_CLASS =
  "sheet-top-bar-title font-heading text-(length:--text-title) leading-(--leading-heading) font-semibold tracking-(--tracking-section)";

export function SheetTopBar({
  title,
  titleId,
  titleRef,
  back,
  action,
  hint,
  className,
}: {
  /** The popup title; wraps to two lines, then cuts with an ellipsis. */
  title: string;
  /**
   * Names the island from this heading instead of the dialog's own title. A
   * nested choice inside a form island passes this, so the plain heading
   * never replaces the form's title.
   */
  titleId?: string;
  /** Receives focus when the popup opens instead of its first field. */
  titleRef?: Ref<HTMLHeadingElement>;
  /**
   * The circle on the left: a dismiss cross, or a back chevron that leaves a
   * nested choice and returns to the sheet that opened it.
   */
  back?: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
    /** A chevron instead of the cross, for one step back. */
    chevron?: boolean;
  };
  action?: SheetTopBarAction;
  /**
   * Dynamic status or context under the title, such as a save in flight or a
   * discard prompt. It never repeats the selected option: the option list
   * already marks its own selection.
   */
  hint?: ReactNode;
  className?: string;
}) {
  // The Tick's label doubles as the accessible name and the styled tooltip,
  // so no native `title` is set beside it.
  const actionTooltip = useTooltip(action?.label);

  return (
    <div data-slot="sheet-top-bar" className={cn("sheet-top-bar", className)}>
      {back ? (
        back.chevron ? (
          <BackButton
            surface="overlay"
            label={back.label}
            disabled={back.disabled}
            onClick={back.onClick}
          />
        ) : (
          <CloseButton
            label={back.label}
            disabled={back.disabled}
            onClick={back.onClick}
          />
        )
      ) : (
        <span aria-hidden className="sheet-top-bar-space" />
      )}
      {titleId === undefined ? (
        <DialogPrimitive.Title
          ref={titleRef}
          data-slot="dialog-title"
          tabIndex={-1}
          className={TITLE_CLASS}
        >
          <HeadingText text={title} />
        </DialogPrimitive.Title>
      ) : (
        <h2 id={titleId} tabIndex={-1} className={TITLE_CLASS}>
          <HeadingText text={title} />
        </h2>
      )}
      {action ? (
        <LoadingButton
          type={action.form ? "submit" : "button"}
          form={action.form}
          variant={action.variant ?? "default"}
          size="icon-sm"
          shape="circle"
          aria-label={action.label}
          loading={action.loading}
          disabled={action.disabled}
          onClick={action.onClick}
          {...actionTooltip}
        >
          <Check aria-hidden />
        </LoadingButton>
      ) : (
        <span aria-hidden className="sheet-top-bar-space" />
      )}
      {hint !== undefined && (
        // A hint is the bar's only state line, and it appears on its own: it
        // announces the discard prompt and a save in flight instead of leaving
        // those states to the eye alone.
        <p className="ui-field-sheet-selection" role="status">
          {hint}
        </p>
      )}
    </div>
  );
}
