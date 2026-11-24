import Link from "next/link";
import type { ComponentProps } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost";
export type ButtonSize = "md" | "sm" | "icon";

/**
 * The business app's button: a capsule (a circle for icon-only), 36 high on
 * wide and 44 on phone, 16 px icons, colour feedback on the fast timing and
 * a slight press scale from globals.css (`docs-button`).
 */
const base =
  "docs-button inline-flex shrink-0 items-center justify-center gap-2 rounded-full border border-transparent text-body font-medium whitespace-nowrap select-none disabled:pointer-events-none disabled:opacity-45 disabled:shadow-none [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0";

const sizes: Record<ButtonSize, string> = {
  md: "h-(--control-h) px-4",
  sm: "h-(--control-h-sm) px-3",
  icon: "size-(--control-h) p-0",
};

const variants: Record<ButtonVariant, string> = {
  primary:
    "bg-primary text-on-primary shadow-primary hover:bg-primary-hover active:bg-primary-active active:shadow-control",
  secondary:
    "border-line-strong bg-surface text-ink shadow-control hover:border-line-hover hover:bg-surface-hover active:bg-surface-active active:shadow-none",
  ghost:
    "text-ink-soft hover:bg-surface-muted hover:text-ink active:bg-muted-hover active:text-ink",
};

/**
 * Plain join, not `cn`: tailwind-merge reads the `text-body` size beside a
 * variant's `text-ink` colour as one conflict and drops a class. Callers pass
 * layout classes only, so there is nothing to merge.
 */
export function buttonClasses({
  variant = "primary",
  size = "md",
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}) {
  return [base, sizes[size], variants[variant], className]
    .filter(Boolean)
    .join(" ");
}

export function Button({
  variant,
  size,
  className,
  type = "button",
  ...props
}: ComponentProps<"button"> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return (
    <button
      type={type}
      className={buttonClasses({ variant, size, className })}
      {...props}
    />
  );
}

/** A link styled as a button; use for navigation, `Button` for actions. */
export function ButtonLink({
  variant,
  size,
  className,
  ...props
}: ComponentProps<typeof Link> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <Link className={buttonClasses({ variant, size, className })} {...props} />
  );
}
