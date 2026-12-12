import {
  useContext,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useScrollEdgeFade } from "@/ui/lib/scroll-edge-fades";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";

import { Dialog, DialogOverlay, DialogPortal } from "@/ui/components/ui/dialog";
import { SheetTopBar } from "@/ui/components/ui/sheet-top-bar";
import {
  SheetHostContext,
  useSheetChoiceHost,
  useSheetResizeMotion,
} from "./sheet-morph";
import { sheetScrim, sheetSurface } from "./sheet-motion";
import { useCloseOnChoiceOpen } from "@/ui/lib/choice-open";
import { useDialogRef } from "@/ui/lib/overlay-registry";

export function useSmallScreen() {
  return useFormFactor();
}

export function FieldActionSheet({
  open,
  onOpenChange,
  onOpenChangeComplete,
  title,
  selectedLabel,
  children,
  initialFocus,
  returnFocusRef,
  keepMounted = false,
  forceOverlay = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  title: string;
  selectedLabel?: string;
  children: ReactNode;
  initialFocus?: DialogPrimitive.Popup.Props["initialFocus"];
  /** The field that opened the choice. Taps do not always focus a button,
   *  so the opener is the surest place to return to. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** Keep the portal mounted while closed. Defaults to false so closed sheets
   *  leave no hidden portals on `document.body`. */
  keepMounted?: boolean;
  /** Render the backdrop even when opened inside a parent Base UI Dialog or
   *  Drawer (for example the phone company picker over the navigation drawer). */
  forceOverlay?: boolean;
}) {
  const parent = useContext(SheetHostContext);
  const id = useId();
  const { choice, slot, context } = useSheetChoiceHost(open);
  const popup = useSheetResizeMotion(!parent && open);
  // The shell's shortcut guard reads this registry instead of querying the
  // document for `role="dialog"` on every key press.
  const registerDialog = useDialogRef();
  const popupRef = useCallback(
    (node: HTMLDivElement | null) => {
      popup(node);
      registerDialog(node);
    },
    [popup, registerDialog],
  );
  // Only the page launcher should hold focus when it opens.
  const closeOnChoice = useCallback(() => onOpenChange(false), [onOpenChange]);
  useCloseOnChoiceOpen(closeOnChoice, open);
  // A nested choice hides the outer form, including the field that opened it.
  // Remember that field so going back lands where staff left off.
  const returnFocus = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // The sheet body is the island's one scroller once the keyboard takes its
  // room, so it states its own edge fade.
  const scrollRef = useRef<HTMLDivElement>(null);
  useScrollEdgeFade(scrollRef);
  const [choiceRoot, setChoiceRoot] = useState<HTMLDivElement | null>(null);
  const nested = Boolean(parent && open && parent.open);

  useLayoutEffect(() => {
    if (!parent) return;
    if (open && parent.open) {
      const active = document.activeElement;
      if (!returnFocus.current) {
        const opener = returnFocusRef?.current;
        if (opener?.isConnected) returnFocus.current = opener;
        else if (
          active instanceof HTMLElement &&
          active !== document.body &&
          !parent.slot.current?.contains(active)
        )
          returnFocus.current = active;
      }
      parent.show({
        id,
        title,
        selectedLabel,
        close: () => onOpenChange(false),
      });
    } else {
      parent.hide(id);
    }
  }, [parent, open, id, title, selectedLabel, onOpenChange, returnFocusRef]);

  useLayoutEffect(() => {
    if (!parent) return;
    return () => parent.hide(id);
  }, [parent, id]);

  // Base UI only manages focus for its own popup; a choice shown inside the
  // outer island moves focus itself once it is visible.
  useLayoutEffect(() => {
    if (!nested || !choiceRoot) return;
    const frame = requestAnimationFrame(() => {
      if (choiceRoot.contains(document.activeElement)) return;
      const target =
        typeof initialFocus === "function"
          ? initialFocus("")
          : typeof initialFocus === "object"
            ? initialFocus.current
            : initialFocus;
      if (target === false) return;
      const element =
        target instanceof HTMLElement
          ? target
          : choiceRoot.querySelector<HTMLElement>(
              'input:not([type="hidden"]):not(:disabled), [role="option"]:not([aria-disabled="true"]), button:not(:disabled), [tabindex]:not([tabindex="-1"])',
            );
      element?.focus({ preventScroll: true });
      element?.scrollIntoView({ block: "nearest", behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, [nested, choiceRoot, initialFocus]);

  useLayoutEffect(() => {
    if (nested) return;
    const trigger = returnFocus.current;
    returnFocus.current = null;
    if (!trigger) return;
    // Wait for the outer form to be shown again before focusing into it.
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      // The hosting sheet's own container and the closing choice's slot are
      // no resting place either: the container only catches the focus the
      // hidden form dropped, and every other return path skips both, so
      // going back must land on the field that opened the choice.
      const lost =
        !active ||
        active === document.body ||
        !active.isConnected ||
        active.getClientRects().length === 0 ||
        active === trigger.closest('[role="dialog"]') ||
        (parent?.slot.current?.contains(active) ?? false);
      if (lost && trigger.isConnected && trigger.getClientRects().length)
        trigger.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [nested, parent?.slot]);

  // Start on the first field, never on the bar's X, so Enter acts on the
  // island instead of dismissing it. Choice lists pass their selected option.
  const startAtFirstField = () =>
    bodyRef.current?.querySelector<HTMLElement>(
      'input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled), [role="combobox"]:not(:disabled), [role="option"]:not([aria-disabled="true"]), button:not(:disabled)',
    ) ?? true;

  const body = (
    <div ref={bodyRef} className="ui-field-sheet-body">
      <div className="ring-room">{children}</div>
    </div>
  );

  if (parent) {
    return open && parent.open && parent.slot.current
      ? createPortal(
          <div
            ref={setChoiceRoot}
            data-slot="field-action-sheet-choice"
            onKeyDownCapture={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onOpenChange(false);
              }
            }}
          >
            {body}
          </div>,
          parent.slot.current,
        )
      : null;
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (!next && details.reason === "escape-key")
          details.event.preventDefault();
        // A backdrop tap during a nested choice only goes back one step.
        if (!next && details.reason === "outside-press" && choice) {
          details.cancel();
          choice.close();
          return;
        }
        onOpenChange(next);
      }}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      {/* Closed sheets leave their portals unmounted by default so scrolling
          registers never keep hidden body-level portals around. Base UI keeps
          the portal mounted through `[data-ending-style]` exit transitions and
          unmounts it once closed. */}
      <DialogPortal keepMounted={keepMounted}>
        <DialogOverlay
          forceRender={keepMounted || forceOverlay}
          data-slot="field-action-sheet-overlay"
          className="w-screen"
          {...sheetScrim(true)}
        />
        <DialogPrimitive.Popup
          ref={popupRef}
          initialFocus={initialFocus ?? startAtFirstField}
          finalFocus={returnFocusRef}
          data-slot="field-action-sheet-content"
          data-choosing={choice ? "true" : undefined}
          {...sheetSurface(true)}
          onKeyDownCapture={(event) => {
            // A nested choice portals its own subtree, so Escape inside it
            // never reaches here. From the bar's "Back to ..." button it does,
            // and it must step back one level instead of closing the island.
            if (!choice || event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            choice.close();
          }}
          className="ui-field-sheet fixed z-50 flex flex-col overflow-hidden border border-border bg-popover text-(length:--text-body) text-popover-foreground shadow-(--shadow-float) outline-none"
        >
          <SheetTopBar
            className="field-sheet-top-bar"
            title={choice?.title ?? title}
            hint={
              (choice?.selectedLabel ?? selectedLabel) !== undefined
                ? `Current: ${choice?.selectedLabel ?? selectedLabel}`
                : undefined
            }
            back={
              choice
                ? {
                    label: `Back to ${title}`,
                    onClick: choice.close,
                    chevron: true,
                  }
                : { label: "Close", onClick: () => onOpenChange(false) }
            }
          />
          <SheetHostContext.Provider value={context}>
            <div
              ref={scrollRef}
              className="ui-field-sheet-scroll scroll-edge-fade-y min-h-0 flex-1 overflow-y-auto overscroll-contain"
            >
              <div className="ui-field-sheet-primary" hidden={Boolean(choice)}>
                {body}
              </div>
              <div
                className="ui-field-sheet-choice"
                hidden={!choice}
                ref={slot}
              />
            </div>
          </SheetHostContext.Provider>
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
  );
}
