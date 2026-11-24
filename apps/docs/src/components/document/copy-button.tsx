"use client";

import { useLayoutEffect, useRef } from "react";
import { Check, Copy } from "lucide-react";
import { Button, type ButtonVariant } from "@/components/ui/button";
import { copy as siteCopy } from "@/content/copy";
import type { CopyState } from "./hooks";
import { motionTiming, play } from "./motion";

/**
 * Copy link with its "Copied" state: the check icon pops in and the label
 * changes for 2 seconds. Icon-only in the stuck wide toolbar.
 */
export function CopyButton({
  state,
  onCopy,
  variant = "secondary",
  iconOnly = false,
  className,
}: {
  state: CopyState;
  onCopy: () => void;
  variant?: ButtonVariant;
  iconOnly?: boolean;
  className?: string;
}) {
  const icon = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  const copied = state === "copied";
  const label = copied ? siteCopy.viewer.copied : siteCopy.viewer.copy;

  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const { enter, ease } = motionTiming();
    void play(
      icon.current,
      [
        { transform: "scale(0.5)", opacity: 0 },
        { transform: "none", opacity: 1 },
      ],
      { duration: enter, easing: ease },
    );
  }, [copied]);

  return (
    <Button
      variant={variant}
      size={iconOnly ? "icon" : undefined}
      aria-label={iconOnly ? label : undefined}
      title={iconOnly ? label : undefined}
      onClick={onCopy}
      className={className}
    >
      <span ref={icon} className="inline-flex">
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </span>
      {iconOnly ? null : <span aria-live="polite">{label}</span>}
    </Button>
  );
}
