import { useState } from "react";
import { Building2, Plus } from "lucide-react";
import { Select as SelectPrimitive } from "@base-ui/react/select";

import { COMPANY_DETAILS } from "@kataria-syntex/shared";

import { useMasters } from "@/store/masters";
import { Button } from "@/ui/components/ui/button";
import { Select, SelectContent, SelectItem } from "@/ui/components/ui/select";
import { ThinCreateDialog } from "@/ui/components/ui/picker";

/**
 * The active company, switched from the top of the app: a quiet trigger
 * in the content header and the company line in
 * the nav drawer. Entries and stock are kept per company, so this drives which
 * register the pages show.
 */
export function CompanySwitcher({ variant }: { variant: "header" | "drawer" }) {
  const loaded = useMasters((s) => s.loaded);
  const companies = useMasters((s) => s.companies);
  const activeCompanyId = useMasters((s) => s.activeCompanyId);
  const setActiveCompany = useMasters((s) => s.setActiveCompany);
  const addCompany = useMasters((s) => s.addCompany);
  const [open, setOpen] = useState(false);
  const [thinOpen, setThinOpen] = useState(false);

  const active = companies.find((c) => c.id === activeCompanyId) ?? null;
  const label = active?.name ?? (loaded ? "No company" : COMPANY_DETAILS.name);

  const trigger =
    variant === "header" ? (
      <Button
        variant="ghost"
        title="Switch company"
        aria-label={`Company: ${label}`}
        className="company-switcher"
      >
        <Building2
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <span className="company-switcher-label">{label}</span>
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
          setOpen(false);
          if (next) setActiveCompany(next);
        }}
      >
        <SelectPrimitive.Trigger render={trigger} />
        <SelectContent
          align="end"
          alignItemWithTrigger={false}
          className="min-w-56"
          footer={
            <div className="border-t border-border mt-1 pt-1">
              <Button
                type="button"
                variant="ghost"
                className="w-full justify-start gap-2 px-3 font-medium"
                onClick={() => {
                  setOpen(false);
                  setThinOpen(true);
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
