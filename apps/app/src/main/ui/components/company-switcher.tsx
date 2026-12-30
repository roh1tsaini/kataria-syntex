import {
  memo,
  Suspense,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Building2, ChevronDown } from "lucide-react";

import { useMasters } from "@/store/masters";
import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
import { Button } from "@/ui/components/ui/button";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { TextBar } from "@/ui/components/motion";
import { lastCompanyName } from "@/ui/lib/loaded-shape";
import { cn } from "@/ui/lib/cn";

// The company list menu (the select overlay family) mounts only when the
// switcher first opens, so it stays off the shell's first paint. The trigger
// pill below is the static fallback while the chunk loads, warmed on the
// hover or focus that precedes the tap.
const loadCompanySelect = () =>
  import("@/ui/components/company-select").then((m) => ({
    default: m.CompanySelect,
  }));
// A dedicated warmup instance: prefetching must not consume the render
// instance's one-shot lazy, which the retry below replaces with a fresh one.
const companySelectWarmup = lazyRoute(loadCompanySelect);
warmLater(companySelectWarmup.preload);
const prefetchCompanySelect = () => {
  void companySelectWarmup.preload().catch(() => {});
};

/**
 * The active company, switched from the sidebar or phone navigation menu.
 * Entries and stock are kept per company, so this drives which
 * register the pages show.
 */
export const CompanySwitcher = memo(function CompanySwitcher({
  variant,
  note,
  onNavigate,
}: {
  variant: "sidebar" | "rail" | "drawer";
  /** A quiet second line under the company name. */
  note?: ReactNode;
  /**
   * Runs once a pick moves on, so the surface holding the switcher (the phone
   * drawer) closes itself before the next screen takes over, the same way the
   * drawer's navigation links do.
   */
  onNavigate?: () => void;
}) {
  const loaded = useMasters((s) => s.companiesLoaded);
  const companies = useMasters((s) => s.companies);
  const activeCompanyId = useMasters((s) => s.activeCompanyId);
  const setActiveCompany = useMasters((s) => s.setActiveCompany);
  const [open, setOpen] = useState(false);
  const [wantMenu, setWantMenu] = useState(false);
  // A failed chunk drops back to the pill and retries on the next press,
  // under a fresh lazyRoute component (a rejected lazy never re-imports).
  const [CompanySelect, setCompanySelect] = useState(() =>
    lazyRoute(loadCompanySelect),
  );
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const companyItems = useMemo(
    () => companies.map(({ id, name }) => ({ value: id, label: name })),
    [companies],
  );

  const active = companies.find((c) => c.id === activeCompanyId) ?? null;
  // Until the list arrives the pill keeps the name it showed last time.
  const label = active?.name ?? (loaded ? "No company" : lastCompanyName());
  const drawer = variant === "drawer";
  const rail = variant === "rail";
  // The pill truncates a long name, so the styled tooltip carries the full one
  // beside the accessible label, the way the wide sidebar toggles do.
  const tooltip = useTooltip(label ? `Company: ${label}` : "Company", {
    placement: rail ? "right" : "auto",
  });

  const trigger = (
    <Button
      ref={triggerRef}
      variant={drawer ? "outline" : "ghost"}
      shape="control"
      {...tooltip}
      aria-label={label ? `Company: ${label}` : "Company"}
      // Until the select chunk lands this pill is the trigger, so it carries
      // the combobox contract the loaded trigger owns; the primitive takes
      // these over once it renders the same element.
      role="combobox"
      aria-haspopup="listbox"
      // The menu owns `open` once its chunk lands, so this pill states the same
      // thing the loaded trigger does instead of a fixed `false`.
      aria-expanded={wantMenu && open}
      className={cn(
        "company-switcher",
        drawer
          ? "company-switcher-drawer"
          : rail
            ? "company-switcher-rail"
            : "company-switcher-sidebar",
      )}
      // The pill warms the menu chunk on the same hover and focus its label
      // waits on, so one handler runs both instead of a wrapper element.
      onPointerEnter={(event) => {
        prefetchCompanySelect();
        tooltip.onPointerEnter(event);
      }}
      onFocus={(event) => {
        prefetchCompanySelect();
        tooltip.onFocus(event);
      }}
      onPointerDown={() => {
        tooltip.onPointerDown();
      }}
      onClick={() => {
        setWantMenu(true);
        setOpen(true);
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        setWantMenu(true);
        setOpen(true);
      }}
    >
      <span className="company-switcher-mark" aria-hidden>
        <Building2 />
      </span>
      {!rail && (
        <>
          <span className="company-switcher-text">
            <span className="company-switcher-label">
              {label ?? <TextBar className="w-28" />}
            </span>
            {note}
          </span>
          <ChevronDown className="company-switcher-chevron" aria-hidden />
        </>
      )}
    </Button>
  );

  if (!wantMenu) return trigger;
  return (
    <LazyLoadBoundary
      fallback={trigger}
      onError={() => {
        setOpen(false);
        setWantMenu(false);
        setCompanySelect(() => lazyRoute(loadCompanySelect));
      }}
    >
      <Suspense fallback={trigger}>
        <CompanySelect
          open={open}
          onOpenChange={setOpen}
          trigger={trigger}
          triggerRef={triggerRef}
          drawer={drawer}
          companies={companies}
          companyItems={companyItems}
          activeId={active?.id ?? null}
          onPick={setActiveCompany}
          onNavigate={onNavigate}
        />
      </Suspense>
    </LazyLoadBoundary>
  );
});
