import { useState } from "react";
import { Building2, Check, ChevronDown, Plus } from "lucide-react";

import { COMPANY_DETAILS } from "@kataria-syntex/shared";

import { useMasters } from "@/store/masters";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { ThinCreateDialog } from "@/ui/components/ui/picker";
import { cn } from "@/ui/lib/cn";

/**
 * The active company, switched from the top of the app (design.md): a
 * bordered card pill in the desktop header and the company line in the nav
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
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        title="Switch company"
        className="btn-motion inline-flex h-8 min-w-0 items-center gap-1.5 rounded-[10px] border border-border bg-card px-2.5 text-xs font-medium text-foreground [@media(hover:hover)]:hover:bg-muted active:bg-muted"
      >
        <Building2
          className="size-3.5 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <span className="max-w-[140px] truncate">{label}</span>
        <ChevronDown
          className="size-3 shrink-0 text-muted-foreground"
          aria-hidden
        />
      </button>
    ) : (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        title="Switch company"
        className="btn-motion -ml-2 flex min-h-11 max-w-full min-w-0 items-center gap-1 rounded-md px-2 py-1 text-[13px] text-muted-foreground touch-44 [@media(hover:hover)]:hover:text-foreground active:text-foreground"
      >
        <span className="truncate">{label}</span>
        <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden />
      </button>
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
              <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">
                No company yet. Add one to start entering stock.
              </p>
            ) : (
              companies.map((company) => {
                const isActive = company.id === activeCompanyId;
                return (
                  <button
                    key={company.id}
                    type="button"
                    onClick={() => {
                      setActiveCompany(company.id);
                      setOpen(false);
                    }}
                    className={cn(
                      "btn-motion flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-2 text-left",
                      !isActive &&
                        "[@media(hover:hover)]:hover:bg-muted active:bg-muted",
                    )}
                  >
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate text-[13px]",
                        isActive && "font-medium",
                      )}
                    >
                      {company.name}
                    </span>
                    {isActive && (
                      <Check
                        className="size-4 shrink-0 text-primary"
                        aria-hidden
                      />
                    )}
                  </button>
                );
              })
            )}
            <button
              type="button"
              onClick={() => setThinOpen(true)}
              className="btn-motion mt-1 flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-2 text-left text-[13px] font-medium text-primary [@media(hover:hover)]:hover:bg-muted active:bg-muted"
            >
              <Plus className="size-4 shrink-0" aria-hidden />
              Add company
            </button>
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
