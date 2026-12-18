import { cn } from "@/ui/lib/cn";
import "./primitives.css";

/**
 * The spinner's glyph: eight rounded spokes around a hollow center. The
 * leading spoke sits at full opacity and each spoke behind it steps down, so
 * the plain clockwise `animate-spin` rotation reads as one smooth trailing
 * sweep instead of a blinking ring. The stroke is currentColor, so every
 * surface tints it with its own ink token.
 */
function SpinnerIcon(props: React.ComponentProps<"svg">) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.3"
      strokeLinecap="round"
      {...props}
    >
      <line
        x1="12"
        y1="3.2"
        x2="12"
        y2="7.0"
        transform="rotate(0 12 12)"
        opacity="1"
      />
      <line
        x1="12"
        y1="3.2"
        x2="12"
        y2="7.0"
        transform="rotate(45 12 12)"
        opacity="0.18"
      />
      <line
        x1="12"
        y1="3.2"
        x2="12"
        y2="7.0"
        transform="rotate(90 12 12)"
        opacity="0.27"
      />
      <line
        x1="12"
        y1="3.2"
        x2="12"
        y2="7.0"
        transform="rotate(135 12 12)"
        opacity="0.37"
      />
      <line
        x1="12"
        y1="3.2"
        x2="12"
        y2="7.0"
        transform="rotate(180 12 12)"
        opacity="0.48"
      />
      <line
        x1="12"
        y1="3.2"
        x2="12"
        y2="7.0"
        transform="rotate(225 12 12)"
        opacity="0.6"
      />
      <line
        x1="12"
        y1="3.2"
        x2="12"
        y2="7.0"
        transform="rotate(270 12 12)"
        opacity="0.73"
      />
      <line
        x1="12"
        y1="3.2"
        x2="12"
        y2="7.0"
        transform="rotate(315 12 12)"
        opacity="0.86"
      />
    </svg>
  );
}

/**
 * The app's one spinner.
 *
 * It is decoration by default: the control around it already says what is
 * happening (`LoadingButton` sets `aria-busy`, a skeleton announces its own
 * region), so a second `role="status"` would repeat the same news. A caller
 * that needs the spinner to be the only voice on screen names it, through
 * `label` or an `aria-label`, and then it carries the status role under that
 * name instead.
 */
function Spinner({
  className,
  label,
  "aria-label": ariaLabel,
  ...props
}: React.ComponentProps<"svg"> & {
  /** Names the spinner for assistive tech; omit for a decorative one. */
  label?: string;
}) {
  const name = label ?? ariaLabel;
  return (
    <SpinnerIcon
      data-slot="spinner"
      role={name ? "status" : undefined}
      aria-label={name}
      aria-hidden={name ? undefined : "true"}
      className={cn("size-(--icon-size) animate-spin", className)}
      {...props}
    />
  );
}

export { Spinner, SpinnerIcon };
