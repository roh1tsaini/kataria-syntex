import { useRef, useState } from "react";
import { Building2, ChevronDown, Plus } from "lucide-react";
import { Select as SelectPrimitive } from "@base-ui/react/select";

import { COMPANY_DETAILS } from "@kataria-syntex/shared";

import { useMasters } from "@/store/masters";
import { Button } from "@/ui/components/ui/button";
import { Select, SelectContent, SelectItem } from "@/ui/components/ui/select";
import { ThinCreateDialog } from "@/ui/components/ui/picker";
import { blockWorkNavigation } from "@/ui/lib/save-guard";
import { useChoiceBinding } from "@/ui/components/choice-page";

/**
 * The active company, switched from the sidebar or phone navigation menu.
 * Entries and stock are kept per company, so this drives which
 * register the pages show.
 */
export function CompanySwitcher({
  variant,
  compact = false,
}: {
  variant: "sidebar" | "drawer";
  compact?: boolean;
}) {
  const loaded = useMasters((s) => s.loaded);
  const companies = useMasters((s) => s.companies);
  const activeCompanyId = useMasters((s) => s.activeCompanyId);
  const setActiveCompany = useMasters((s) => s.setActiveCompany);
  const addCompany = useMasters((s) => s.addCompany);
  const [open, setOpen] = useState(false);
  const [thinOpen, setThinOpen] = useState(false);
  const choice = useChoiceBinding(useRef({}).current);

  const active = companies.find((c) => c.id === activeCompanyId) ?? null;
  const label = active?.name ?? (loaded ? "No company" : COMPANY_DETAILS.name);

  const trigger =
    variant === "sidebar" ? (
      <Button
        variant="ghost"
        title={`Company: ${label}`}
        aria-label={`Company: ${label}`}
        className={`company-switcher company-switcher-sidebar${compact ? " company-switcher-compact" : ""}`}
      >
        <Building2
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
        {!compact && <span className="company-switcher-label">{label}</span>}
        {!compact && <ChevronDown className="size-4 shrink-0" aria-hidden />}
      </Button>
    ) : (
      <Button
        variant="ghost"
        title="Switch company"
        aria-label={`Company: ${label}`}
        className="company-switcher company-switcher-drawer"
      >
        <Building2
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <span className="company-switcher-label">{label}</span>
      </Button>
    );

  return (
    <>
      <Select
        items={companies.map((company) => ({
          value: company.id,
          label: company.name,
        }))}
        value={active?.id ?? null}
        open={open}
        onOpenChange={setOpen}
        sheetTitle="Choose company"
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
          align={variant === "sidebar" ? "start" : "end"}
          alignItemWithTrigger={false}
          className="min-w-56"
          footer={
            <div className="border-t border-border mt-1 pt-1">
              <Button
                type="button"
                variant="ghost"
                className="w-full justify-start gap-2 px-3 font-medium"
                onClick={() => {
                  // A newly created company becomes the active one; keep
                  // unfinished work from losing its context with this switch.
                  choice.finishChoice(() => {
                    if (blockWorkNavigation()) return;
                    setOpen(false);
                    setThinOpen(true);
                  });
                }}
              >
                <Plus className="size-4" aria-hidden />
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
      <ThinCreateDialog
        open={thinOpen}
        onOpenChange={setThinOpen}
        title="Add company"
        placeholder="Company name"
        onSubmit={async (name) => {
          await addCompany(name);
        }}
      />
    </>
  );
}
