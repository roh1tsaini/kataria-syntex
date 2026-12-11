"use client";

import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { documentCopy as text } from "@/content/document-copy";
import { motionTiming, play } from "./motion";

type OptionsSheetProps = {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
};

/**
 * Phone "Document options": a bottom sheet on the native modal dialog, so the
 * page behind is inert and focus stays inside while it is open. Escape, the
 * close button, Done and a tap on the dimmed page all close it with the same
 * slide down, and focus returns to the button that opened it.
 */
export function OptionsSheet({ open, onClose, children }: OptionsSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const closing = useRef(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element || !open || element.open) return;
    opener.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    closing.current = false;
    element.showModal();
    const { enter, ease } = motionTiming();
    void play(
      panel.current,
      [{ transform: "translateY(100%)" }, { transform: "none" }],
      { duration: enter + 60, easing: ease },
    );
    void play(element, [{ opacity: 0 }, { opacity: 1 }], {
      duration: enter,
      easing: ease,
      pseudoElement: "::backdrop",
    });
  }, [open]);

  /** Every way out ends in the native close event, which tidies up once. */
  const onClosed = () => {
    closing.current = false;
    onClose();
    opener.current?.focus();
    opener.current = null;
  };

  const requestClose = useCallback(() => {
    const element = dialog.current;
    if (!element?.open || closing.current) return;
    closing.current = true;
    const { exit, ease } = motionTiming();
    // APP.md Section 7: enter and exit share one curve.
    void play(element, [{ opacity: 1 }, { opacity: 0 }], {
      duration: exit,
      easing: ease,
      pseudoElement: "::backdrop",
      fill: "forwards",
    });
    void play(
      panel.current,
      [{ transform: "none" }, { transform: "translateY(100%)" }],
      { duration: exit + 40, easing: ease, fill: "forwards" },
    ).then(() => {
      panel.current?.getAnimations().forEach((animation) => animation.cancel());
      element.getAnimations().forEach((animation) => animation.cancel());
      element.close();
    });
  }, []);

  /**
   * A tap on the dimmed page closes the sheet: the backdrop belongs to the
   * dialog element itself, while every tap on the panel lands on a child.
   * Keyboard users have Escape, the close button and Done.
   */
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const onTap = (event: MouseEvent) => {
      if (event.target === element) requestClose();
    };
    element.addEventListener("click", onTap);
    return () => element.removeEventListener("click", onTap);
  }, [requestClose]);

  /** The parent closes it too, for example when the window widens. */
  useEffect(() => {
    if (!open && dialog.current?.open) requestClose();
  }, [open, requestClose]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="document-options-title"
      onCancel={(event) => {
        // Escape: run the same slide down instead of vanishing at once.
        event.preventDefault();
        requestClose();
      }}
      onClose={onClosed}
      className="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[88svh] w-full max-w-none overflow-visible bg-transparent p-0 text-ink backdrop:bg-scrim"
    >
      <div
        ref={panel}
        className="mx-auto flex max-h-[88svh] w-full max-w-[560px] flex-col overflow-y-auto overscroll-contain rounded-t-overlay border-t border-line bg-surface shadow-float"
      >
        <div
          aria-hidden="true"
          className="mx-auto mt-2 h-1 w-9 rounded-full bg-line-strong"
        />
        <div className="flex items-center justify-between gap-3 py-2 pr-2 pl-5">
          <h2
            id="document-options-title"
            className="text-section font-semibold"
          >
            {text.options.title}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            aria-label={text.options.close}
            onClick={requestClose}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
        <div className="flex flex-col gap-6 px-5 pt-2 pb-4">{children}</div>
        <div className="sticky bottom-0 border-t border-line bg-surface px-5 pt-3 pb-[calc(12px+var(--safe-bottom))]">
          <Button className="w-full" onClick={requestClose}>
            {text.options.done}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

/** One labelled group inside the sheet. */
export function OptionGroup({
  id,
  label,
  note,
  children,
}: {
  id: string;
  label: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="text-meta font-medium text-ink-soft">
        {label}
      </h3>
      {children}
      {note ? <p className="text-meta text-ink-soft">{note}</p> : null}
    </section>
  );
}
