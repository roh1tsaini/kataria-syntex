import { memo, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Building2, ChevronDown } from "lucide-react";

import { COMPANY_DETAILS } from "@kataria-syntex/shared/business";

import { useMasters } from "@/store/masters";
import { isWhatsAppTab, useWorkTabs } from "@/store/work-tabs";
import { lazyRoute } from "@/lib/lazy-route";
import {
  supportsWhatsAppTab,
  type WhatsAppMenuAction,
  type WhatsAppMenuEntry,
  type WhatsAppMenuRequest,
} from "@/lib/platform-whatsapp";
import { Button } from "@/ui/components/ui/button";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { cn } from "@/ui/lib/cn";
import { blockWorkNavigation } from "@/ui/lib/save-guard";
import { useWhatsAppOverlayMenu } from "@/ui/lib/whatsapp-menu";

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
  onNavigate,
}: {
  variant: "sidebar" | "rail" | "drawer";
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
  const label = active?.name ?? (loaded ? "No company" : COMPANY_DETAILS.name);
  const drawer = variant === "drawer";
  const rail = variant === "rail";
  // The collapsed rail sits over the work pane, so its company list draws on
  // the transparent view above WhatsApp while the WhatsApp tab is active.
  const whatsAppActive = useWorkTabs(
    (s) =>
      supportsWhatsAppTab() &&
      s.activeId !== null &&
      s.tabs.some((tab) => tab.id === s.activeId && isWhatsAppTab(tab)),
  );
  const overlay = rail && whatsAppActive;
  // The pill truncates a long name, so the styled tooltip carries the full one
  // beside the accessible label, the way the wide sidebar toggles do.
  const tooltip = useTooltip(`Company: ${label}`, {
    placement: rail ? "right" : "auto",
  });
  const companyMenuRequest = (): Omit<WhatsAppMenuRequest, "menuId"> | null => {
    const trigger = triggerRef.current;
    if (!trigger) return null;
    const rect = trigger.getBoundingClientRect();
    const entries: WhatsAppMenuEntry[] =
      companies.length === 0
        ? [{ type: "empty", label: "No company yet." }]
        : companies.map((company) => ({
            type: "item",
            id: "company",
            value: company.id,
            label: company.name,
            checked: company.id === active?.id,
            role: "option",
          }));
    return {
      model: {
        kind: "company",
        ariaLabel: "Choose company",
        entries,
        searchable: companies.length > 8,
        searchPlaceholder: "Search options",
        selectedValue: active?.id ?? null,
      },
      anchor: {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      side: "bottom",
      align: "start",
      sideOffset: 6,
      collisionPadding: 12,
    };
  };
  const onCompanyMenuAction = (action: WhatsAppMenuAction) => {
    if (action.id !== "company" || !action.value) return;
    // Switching is fine with no unfinished work; a pending save or an open
    // work page keeps the current company and its draft.
    if (blockWorkNavigation()) return;
    setActiveCompany(action.value);
    onNavigate?.();
  };
  const companyMenu = useWhatsAppOverlayMenu({
    enabled: overlay,
    triggerRef,
    buildRequest: companyMenuRequest,
    onAction: onCompanyMenuAction,
  });
  useEffect(() => {
    if (overlay) setOpen(false);
  }, [overlay]);

  const trigger = (
    <Button
      ref={triggerRef}
      variant={drawer ? "outline" : "ghost"}
      shape={drawer ? "capsule" : "control"}
      {...tooltip}
      aria-label={`Company: ${label}`}
      // Until the select chunk lands this pill is the trigger, so it carries
      // the combobox contract the loaded trigger owns; the primitive takes
      // these over once it renders the same element.
      role="combobox"
      aria-haspopup="listbox"
      // The menu owns `open` once its chunk lands, so this pill states the same
      // thing the loaded trigger does instead of a fixed `false`.
      aria-expanded={overlay ? companyMenu.open : wantMenu && open}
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
        if (!overlay) prefetchCompanySelect();
        tooltip.onPointerEnter(event);
      }}
      onFocus={(event) => {
        if (!overlay) prefetchCompanySelect();
        tooltip.onFocus(event);
      }}
      onPointerDown={() => {
        tooltip.onPointerDown();
        if (overlay) companyMenu.onPointerDown();
      }}
      onClick={(event) => {
        if (overlay) {
          companyMenu.onClick(event);
          return;
        }
        setWantMenu(true);
        setOpen(true);
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        if (overlay) {
          companyMenu.openMenu();
          return;
        }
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
            <span className="company-switcher-label">{label}</span>
          </span>
          <ChevronDown className="company-switcher-chevron" aria-hidden />
        </>
      )}
    </Button>
  );

  if (overlay || !wantMenu) return trigger;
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
