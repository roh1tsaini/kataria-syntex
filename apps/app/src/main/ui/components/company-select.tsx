import {
  lazy,
  Suspense,
  useState,
  type ReactElement,
  type RefObject,
} from "react";
import { Plus } from "lucide-react";
import { Select as SelectPrimitive } from "@base-ui/react/select";

import { Button } from "@/ui/components/ui/button";
import { Select, SelectContent, SelectItem } from "@/ui/components/ui/select";
import { blockWorkNavigation } from "@/ui/lib/save-guard";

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
  onAddCompany,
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
  onAddCompany: (name: string) => Promise<void>;
}) {
  const [thinOpen, setThinOpen] = useState(false);
  return (
    <>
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
          if (next) onPick(next);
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
                  onOpenChange(false);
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
            onSubmit={onAddCompany}
          />
        </Suspense>
      )}
    </>
  );
}
