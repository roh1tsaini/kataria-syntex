import type { ComponentProps } from "react";
import { cn } from "@kataria-syntex/shared/cn";
import { Container } from "@/components/ui/container";

type Tone = "default" | "surface" | "sunken" | "dark";
type Space = "md" | "lg";

const tones: Record<Tone, string> = {
  default: "",
  surface: "bg-surface",
  sunken: "bg-surface-sunken",
  dark: "bg-dark text-on-dark",
};

const spaces: Record<Space, string> = {
  md: "py-14 md:py-[84px]",
  lg: "py-20 md:py-28 lg:py-36",
};

/**
 * A page section (design.md Section 3): a solid tone, vertical rhythm and
 * content in a Container. The section is `relative`, so thread anchors and
 * other art can position against its full width.
 *
 * - `tone`: paper (`default`), `surface`, `sunken` or `dark` (sets
 *   `data-surface="dark"` for on-dark links, buttons and focus rings).
 * - `space`: `md` (56px phone, 84px from 768px) or `lg` editorial rhythm.
 * - `wide`: the 1360px measure; `lane`: keep the phone thread lane clear.
 */
export function Section({
  tone = "default",
  space = "md",
  wide = false,
  lane = false,
  className,
  containerClassName,
  children,
  ...props
}: ComponentProps<"section"> & {
  tone?: Tone;
  space?: Space;
  wide?: boolean;
  lane?: boolean;
  containerClassName?: string;
}) {
  return (
    <section
      data-surface={tone === "dark" ? "dark" : undefined}
      className={cn("relative", spaces[space], tones[tone], className)}
      {...props}
    >
      <Container wide={wide} lane={lane} className={containerClassName}>
        {children}
      </Container>
    </section>
  );
}
