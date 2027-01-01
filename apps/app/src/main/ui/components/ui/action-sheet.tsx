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
  children,
  footer,
  initialFocus,
  returnFocusRef,
  keepMounted = false,
  forceOverlay = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  title: string;
  children: ReactNode;
  /** The sheet's main button, pinned under the scrolling body. A choice shown
   *  inside an outer sheet has none. */
  footer?: ReactNode;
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
  // A picker inside a phone sheet or form island morphs that island in place
  // through its choice slot, so the shared top bar and back step stay put.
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
        close: () => onOpenChange(false),
      });
    } else {
      parent.hide(id);
    }
  }, [parent, open, id, title, onOpenChange, returnFocusRef]);

  useLayoutEffect(() => {
    if (!parent) return;
    return () => parent.hide(id);
  }, [parent, id]);

  // Base UI only manages focus for its own popup; a choice shown inside the
  // outer island moves focus itself as soon as the parent unhides the choice
  // slot, so a key pressed immediately after opening never hits document.body.
  const initialFocusRef = useRef(initialFocus);
  initialFocusRef.current = initialFocus;
  const isActiveChoice = Boolean(
    nested && choiceRoot && parent?.activeId === id,
  );
  useLayoutEffect(() => {
    if (!isActiveChoice || !choiceRoot) return;
    if (choiceRoot.contains(document.activeElement)) return;
    const initial = initialFocusRef.current;
    const target =
      typeof initial === "function"
        ? initial("")
        : typeof initial === "object"
          ? initial.current
          : initial;
    if (target === false) return;
    const element =
      target instanceof HTMLElement
        ? target
        : choiceRoot.querySelector<HTMLElement>(
            'input:not([type="hidden"]):not(:disabled), [role="option"]:not([aria-disabled="true"]), button:not(:disabled), [tabindex]:not([tabindex="-1"])',
          );
    element?.focus({ preventScroll: true });
    element?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [isActiveChoice, choiceRoot]);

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
          className="ui-field-sheet fixed z-(--z-overlay) flex flex-col overflow-hidden border border-border bg-popover text-(length:--text-body) text-popover-foreground outline-none"
        >
          <SheetTopBar
            className="field-sheet-top-bar"
            title={choice?.title ?? title}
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
            <div className="ui-field-sheet-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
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
          {footer && !choice && (
            <div className="ui-field-sheet-footer">{footer}</div>
          )}
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
  );
}
