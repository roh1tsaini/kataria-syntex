import { COMPANY_DETAILS } from "@kataria-syntex/shared";
import { cn } from "@/ui/lib/cn";
import "./shell.css";

/** Shared product identity for the shell and signed-out screens. */
export function BrandMark({
  label = "K",
  size = "md",
}: {
  label?: string;
  size?: "md" | "lg";
}) {
  return (
    <div className={cn("brand-mark", size === "lg" && "brand-mark-lg")}>
      <span aria-hidden>{label}</span>
    </div>
  );
}

/** One-line lockup — mark + product name (auth, download). */
export function BrandLockup() {
  return (
    <div className="brand-lockup">
      <BrandMark size="lg" />
      <div className="min-w-0">
        <div className="brand-lockup-name">{COMPANY_DETAILS.name}</div>
        <div className="brand-lockup-caption">Stock workspace</div>
      </div>
    </div>
  );
}
