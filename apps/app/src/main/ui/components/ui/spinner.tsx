import { cn } from "@/ui/lib/cn";
import "./primitives.css";

/**
 * The spinner's glyph: one solid rounded arc around a hollow center, with no
 * track and no opacity steps. The stroke is currentColor, so every surface
 * gives it one crisp tone from its own ink token.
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
      <path d="M12 3A9 9 0 1 1 3 12" />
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
