import { useState } from "react";
import { Building2, ChevronDown, Plus } from "lucide-react";

import { COMPANY_DETAILS } from "@kataria-syntex/shared";

import { useMasters } from "@/store/masters";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { ThinCreateDialog } from "@/ui/components/ui/picker";
import { RowButton } from "@/ui/components/ui/row-button";

/**
 * The active company, switched from the top of the app (design.md): a
 * bordered card trigger in the desktop header and the company line in the nav
 * drawer. Entries and stock are kept per company, so this drives which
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
        variant="outline"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        title="Switch company"
        className="min-w-0 gap-1.5 rounded-md border-border bg-card px-2.5 text-meta [@media(hover:hover)]:hover:bg-muted"
      >
        <Building2
          className="size-[18px] shrink-0 text-muted-foreground"
          aria-hidden
        />
        <span className="max-w-[140px] truncate">{label}</span>
        <ChevronDown
          className="size-3.5 shrink-0 text-muted-foreground"
          aria-hidden
        />
      </Button>
    ) : (
      <Button
        variant="ghost"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        title="Switch company"
        className="-ml-2 h-auto min-h-11 max-w-full min-w-0 justify-start gap-1 px-2 py-1 text-meta font-normal text-muted-foreground hover:text-foreground"
      >
        <span className="truncate">{label}</span>
        <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden />
      </Button>
    );

  return (
    <>
      {trigger}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[min(32rem,calc(100dvh-2rem))] max-w-sm flex-col gap-4 max-sm:max-h-[85dvh]">
          <DialogHeader className="pr-8">
            <DialogTitle>Company</DialogTitle>
            <DialogDescription>
              Entries and stock stay per company.
            </DialogDescription>
          </DialogHeader>
          <div className="-mx-2 min-h-0 overflow-y-auto">
            {companies.length === 0 ? (
              <p className="px-3 py-6 text-center text-meta text-muted-foreground">
                No company yet. Add one to start entering stock.
              </p>
            ) : (
              companies.map((company) => {
                const isActive = company.id === activeCompanyId;
                return (
                  <RowButton
                    key={company.id}
                    selected={isActive}
                    showCheck
                    onClick={() => {
                      setActiveCompany(company.id);
                      setOpen(false);
                    }}
                  >
                    {company.name}
                  </RowButton>
                );
              })
            )}
            <RowButton
              accent
              className="mt-1"
              onClick={() => setThinOpen(true)}
              leading={<Plus className="size-4 shrink-0" aria-hidden />}
            >
              Add company
            </RowButton>
          </div>
        </DialogContent>
      </Dialog>
      <ThinCreateDialog
        open={thinOpen}
        onOpenChange={setThinOpen}
        title="Add company"
        placeholder="Company name"
        onSubmit={async (name) => {
          await addCompany(name);
          setOpen(false);
        }}
      />
    </>
  );
}
