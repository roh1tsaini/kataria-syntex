import { type ReactElement, type RefObject } from "react";
import { Select as SelectPrimitive } from "@base-ui/react/select";

import { Select, SelectContent, SelectItem } from "@/ui/components/ui/select";
import { blockWorkNavigation } from "@/ui/lib/save-guard";

export type CompanyOption = { id: string; name: string };

/**
 * The company list menu. Loaded on first open so the select overlay family
 * stays off the shell's first paint; the switcher renders the same trigger
 * button until this chunk lands.
 */
export function CompanySelect({
  open,
  onOpenChange,
  trigger,
  triggerRef,
  drawer,
  companies,
  companyItems,
  activeId,
  onPick,
  onNavigate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactElement;
  /** The pill the switcher already rendered, so the first (already-open)
   *  mount can return focus to it when the sheet closes. */
  triggerRef?: RefObject<HTMLElement | null>;
  drawer: boolean;
  companies: readonly CompanyOption[];
  companyItems: readonly { value: string; label: string }[];
  activeId: string | null;
  onPick: (id: string) => void;
  /** Runs after a pick moves on, so the phone drawer closes before the next
   *  screen takes over. */
  onNavigate?: () => void;
}) {
  return (
    <Select
      items={[...companyItems]}
      value={activeId}
      open={open}
      onOpenChange={onOpenChange}
      triggerRef={triggerRef}
      sheetTitle="Choose company"
      sheetForceOverlay={drawer}
      onValueChange={(next) => {
        // Switching is fine with no unfinished work; a pending save or an
        // open work page keeps the current company and its draft.
        if (blockWorkNavigation()) return;
        onOpenChange(false);
        if (next) {
          onPick(next);
          onNavigate?.();
        }
      }}
    >
      <SelectPrimitive.Trigger render={trigger} />
      <SelectContent
        align={drawer ? "end" : "start"}
        alignItemWithTrigger={false}
      >
        {companies.length === 0 && (
          <p className="px-3 py-2 text-muted-foreground">No company yet.</p>
        )}
        {companies.map((company) => (
          <SelectItem key={company.id} value={company.id}>
            {company.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
