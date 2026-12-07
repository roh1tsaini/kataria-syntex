import { lazy, memo, Suspense, useMemo, useState } from "react";
import { Building2, ChevronDown, Plus } from "lucide-react";
import { Select as SelectPrimitive } from "@base-ui/react/select";

import { COMPANY_DETAILS } from "@kataria-syntex/shared/business";

import { useMasters } from "@/store/masters";
import { Button } from "@/ui/components/ui/button";
import { Select, SelectContent, SelectItem } from "@/ui/components/ui/select";
const loadThinCreateDialog = () =>
  import("@/ui/components/ui/picker").then((m) => ({
    default: m.ThinCreateDialog,
  }));
const ThinCreateDialog = lazy(loadThinCreateDialog);
// The company form opens from the list's footer, so its chunk warms on the
// hover or focus that precedes the tap.
const prefetchThinCreateDialog = () => {
  void loadThinCreateDialog().catch(() => {});
};
import { cn } from "@/ui/lib/cn";
import { blockWorkNavigation } from "@/ui/lib/save-guard";

/**
 * The active company, switched from the sidebar or phone navigation menu.
 * Entries and stock are kept per company, so this drives which
 * register the pages show.
 */
export const CompanySwitcher = memo(function CompanySwitcher({
  variant,
}: {
  variant: "sidebar" | "drawer";
}) {
  const loaded = useMasters((s) => s.companiesLoaded);
  const companies = useMasters((s) => s.companies);
  const activeCompanyId = useMasters((s) => s.activeCompanyId);
  const setActiveCompany = useMasters((s) => s.setActiveCompany);
  const addCompany = useMasters((s) => s.addCompany);
  const [open, setOpen] = useState(false);
  const [thinOpen, setThinOpen] = useState(false);
  const companyItems = useMemo(
    () => companies.map(({ id, name }) => ({ value: id, label: name })),
    [companies],
  );

  const active = companies.find((c) => c.id === activeCompanyId) ?? null;
  const label = active?.name ?? (loaded ? "No company" : COMPANY_DETAILS.name);
  const drawer = variant === "drawer";

  const trigger = (
    <Button
      variant={drawer ? "outline" : "ghost"}
      shape={drawer ? "capsule" : "control"}
      // The pill truncates a long name, so the tooltip always carries the full
      // one, matching the accessible label in both the sidebar and the drawer.
      title={`Company: ${label}`}
      aria-label={`Company: ${label}`}
      className={cn(
        "company-switcher",
        drawer ? "company-switcher-drawer" : "company-switcher-sidebar",
      )}
    >
      <span className="company-switcher-mark" aria-hidden>
        <Building2 />
      </span>
      <span className="company-switcher-text">
        <span className="company-switcher-label">{label}</span>
      </span>
      <ChevronDown className="company-switcher-chevron" aria-hidden />
    </Button>
  );

  return (
    <>
      <Select
        items={companyItems}
        value={active?.id ?? null}
        open={open}
        onOpenChange={setOpen}
        sheetTitle="Choose company"
        sheetForceOverlay={drawer}
        onValueChange={(next) => {
          // Switching is fine with no unfinished work; a pending save or an
          // open work page keeps the current company and its draft.
          if (blockWorkNavigation()) return;
          setOpen(false);
          if (next) setActiveCompany(next);
        }}
      >
        <SelectPrimitive.Trigger render={trigger} />
        <SelectContent
          align={drawer ? "end" : "start"}
          alignItemWithTrigger={false}
          footer={
            <div className="mt-1 border-t border-border pt-1">
              <Button
                type="button"
                variant="ghost"
                shape="control"
                className="w-full justify-start gap-2 rounded-(--radius-menu-item) px-3 font-medium text-foreground"
                onPointerEnter={prefetchThinCreateDialog}
                onFocus={prefetchThinCreateDialog}
                onClick={() => {
                  // A newly created company becomes the active one; keep
                  // unfinished work from losing its context with this switch.
                  if (blockWorkNavigation()) return;
                  setOpen(false);
                  setThinOpen(true);
                }}
              >
                <Plus aria-hidden />
                Add company
              </Button>
            </div>
          }
        >
          {companies.length === 0 && (
            <p className="px-3 py-2 text-muted-foreground">
              No company yet. Add one to start entering stock.
            </p>
          )}
          {companies.map((company) => (
            <SelectItem key={company.id} value={company.id}>
              {company.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {thinOpen && (
        <Suspense fallback={null}>
          <ThinCreateDialog
            open={thinOpen}
            onOpenChange={setThinOpen}
            title="Add company"
            onSubmit={async (name) => {
              await addCompany(name);
            }}
          />
        </Suspense>
      )}
    </>
  );
});
