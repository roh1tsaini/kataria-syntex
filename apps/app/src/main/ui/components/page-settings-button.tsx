import { useRef } from "react";
import { createPortal } from "react-dom";
import { Settings } from "lucide-react";
import { usePhoneFab } from "@/ui/hooks/use-phone-fab";
import { Button } from "./ui/button";
import { useTooltip } from "./ui/tooltip";

/**
 * The gear that opens one page's own settings, beside the page's main button.
 * A page with nothing to set has no gear.
 */
export function PageSettingsButton({
  label,
  disabled = false,
  onClick,
  onPreload,
}: {
  /** Names the page it belongs to, for example "Order settings". */
  label: string;
  disabled?: boolean;
  onClick: () => void;
  /** Warms the settings window before the tap. */
  onPreload?: () => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { anchorRef, host, portaled, floating, waiting } =
    usePhoneFab(triggerRef);
  const tooltip = useTooltip(label);
  const trigger = (
    <Button
      ref={triggerRef}
      type="button"
      variant="outline"
      size="icon"
      shape="circle"
      data-place="bar"
      className={
        floating
          ? "dots-button more-menu-fab"
          : waiting
            ? "dots-button more-menu-trigger-pending"
            : "dots-button"
      }
      hidden={waiting || undefined}
      aria-label={label}
      {...tooltip}
      disabled={disabled}
      onPointerEnter={(event) => {
        tooltip.onPointerEnter(event);
        onPreload?.();
      }}
      onFocus={(event) => {
        tooltip.onFocus(event);
        onPreload?.();
      }}
      onClick={onClick}
    >
      <Settings aria-hidden />
    </Button>
  );
  return (
    <>
      {portaled && <span ref={anchorRef} hidden />}
      {floating && host ? createPortal(trigger, host) : trigger}
    </>
  );
}
