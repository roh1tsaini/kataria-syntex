import Link from "next/link";
import type { ComponentProps } from "react";
import { cn } from "@kataria-syntex/shared/cn";

export type ButtonVariant = "primary" | "on-dark" | "ghost";
export type ButtonSize = "md" | "lg";

const base =
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control font-body text-[length:var(--text-body)] font-semibold transition-[color,background-color,border-color,scale] duration-200 ease-out select-none active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-accent text-on-accent hover:bg-accent-hover",
  "on-dark": "bg-dark-accent text-dark hover:bg-on-dark",
  ghost:
    "border-[1.5px] border-current bg-transparent hover:bg-[color-mix(in_srgb,currentColor_8%,transparent)]",
};

const sizes: Record<ButtonSize, string> = {
  md: "h-11 px-5",
  lg: "h-12 px-6",
};

/** Class string for anything that should look like a button (design.md Section 2.9). */
export function buttonClasses({
  variant = "primary",
  size = "md",
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}) {
  return cn(base, variants[variant], sizes[size], className);
}

type StyleProps = { variant?: ButtonVariant; size?: ButtonSize };

export function Button({
  variant,
  size,
  className,
  type = "button",
  ...props
}: ComponentProps<"button"> & StyleProps) {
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
}: ComponentProps<typeof Link> & StyleProps) {
  return (
    <Link className={buttonClasses({ variant, size, className })} {...props} />
  );
}
