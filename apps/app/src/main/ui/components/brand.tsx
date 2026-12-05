import { Building2 } from "lucide-react";
import { COMPANY_DETAILS } from "@kataria-syntex/shared/business";
import "./shell-frame.css";

/** One-line lockup — the app mark + business name (sign-in, downloads, scan approval). */
export function BrandLockup() {
  return (
    <div className="brand-lockup">
      <div className="brand-mark">
        <Building2 className="size-6" aria-hidden />
      </div>
      <div className="min-w-0">
        <div className="brand-lockup-name">{COMPANY_DETAILS.name}</div>
      </div>
    </div>
  );
}
