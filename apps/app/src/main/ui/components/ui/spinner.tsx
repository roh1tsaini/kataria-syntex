import { cn } from "@/ui/lib/cn";
import "./primitives.css";

/**
 * The spinner's glyph: eight evenly spaced radial spokes around a hollow
 * center, with rounded caps, no track and no opacity steps. Every spoke
 * inherits one solid currentColor stroke, so every surface gives it one crisp
 * tone from its own ink token.
 */
function SpinnerIcon(props: React.ComponentProps<"svg">) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      {...props}
    >
      <line x1="12" y1="2" x2="12" y2="6" />
      <line x1="19.07" y1="4.93" x2="16.24" y2="7.76" />
      <line x1="22" y1="12" x2="18" y2="12" />
      <line x1="19.07" y1="19.07" x2="16.24" y2="16.24" />
      <line x1="12" y1="22" x2="12" y2="18" />
      <line x1="4.93" y1="19.07" x2="7.76" y2="16.24" />
      <line x1="2" y1="12" x2="6" y2="12" />
      <line x1="4.93" y1="4.93" x2="7.76" y2="7.76" />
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
