import { COMPANY_DETAILS } from "@kataria-syntex/shared";
import "./shell.css";

/** One-line lockup — mark + product name (auth, download). */
export function BrandLockup() {
  return (
    <div className="brand-lockup">
      <div className="brand-mark brand-mark-lg">
        <span aria-hidden>K</span>
      </div>
      <div className="min-w-0">
        <div className="brand-lockup-name">{COMPANY_DETAILS.name}</div>
      </div>
    </div>
  );
}
