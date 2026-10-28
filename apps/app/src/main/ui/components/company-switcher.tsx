import { useState } from "react";
import { Building2, Plus } from "lucide-react";

import { COMPANY_DETAILS } from "@kataria-syntex/shared";

import { useMasters } from "@/store/masters";
import { Button } from "@/ui/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
} from "@/ui/components/ui/combobox";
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
        <span className="company-switcher-label">
          <ComboboxValue placeholder={label} />
        </span>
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
        <span className="company-switcher-label">
          <ComboboxValue placeholder={label} />
        </span>
      </Button>
    );

  return (
    <>
      <Combobox
        items={companies}
        value={active}
        open={open}
        onOpenChange={setOpen}
        itemToStringLabel={(company) => company.name}
        itemToStringValue={(company) => company.id}
        isItemEqualToValue={(company, current) => company.id === current.id}
        onValueChange={(next) => {
          setOpen(false);
          if (next) setActiveCompany(next.id);
        }}
      >
        <ComboboxTrigger render={trigger} />
        <ComboboxContent
          align="end"
          className="min-w-56"
          sheetOpen={open}
          onSheetOpenChange={setOpen}
          sheetTitle="Choose company"
        >
          <ComboboxEmpty>
            No company yet. Add one to start entering stock.
          </ComboboxEmpty>
          <ComboboxList>
            {(company) => (
              <ComboboxItem key={company.id} value={company}>
                {company.name}
              </ComboboxItem>
            )}
          </ComboboxList>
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
        </ComboboxContent>
      </Combobox>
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
