import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactElement,
  type ReactNode,
  type RefObject,
  type KeyboardEvent,
} from "react";
import { Menu } from "@base-ui/react/menu";
import { Check, ChevronRight } from "lucide-react";
import { fmtDay, typedDay, foldSearch } from "@kataria-syntex/shared/format";
import {
  makeCustomRegisterPeriod,
  registerPeriodParts,
} from "@kataria-syntex/app-core/registers";

import { Input } from "@/ui/components/ui/input";
import { cn } from "@/ui/lib/cn";
import {
  RegisterFilterMenuFieldContext,
  type RegisterFilterMenuFieldProps,
} from "@/ui/components/register-filter-menu-context";

const MENU_SURFACE_CLASS =
  "ui-menu isolate z-(--z-popover) flex max-h-(--available-height) origin-(--transform-origin) flex-col overflow-hidden rounded-(--radius-surface) border border-border bg-popover p-(--menu-padding) text-popover-foreground outline-none";

const MENU_ITEM_CLASS =
  "register-filter-option ui-menu-item flex min-h-(--row-h-menu) w-full cursor-default items-center gap-3 rounded-(--radius-menu-item) px-3 py-2 text-(length:--text-body) outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-45 data-highlighted:bg-(--quiet-hover) data-highlighted:text-foreground";

/** Parses a typed Indian day-month-year date into the stored ISO day. */
function parseIndianDate(text: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  )
    return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** A compact custom-range field: typed in numbers as DD/MM/YYYY, and shown like
 *  every other date once the person moves on. */
function IndianDateInput({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: string;
  min?: string;
  max?: string;
  onChange: (iso: string) => void;
}) {
  /** What is being typed; null while the field is only showing its date. */
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label>
      <span>{label}</span>
      <Input
        type="text"
        inputMode="numeric"
        placeholder="DD/MM/YYYY"
        aria-label={label}
        value={draft ?? (value ? fmtDay(value) : "")}
        onFocus={() => setDraft(value ? typedDay(value) : "")}
        onChange={(event) => {
          const next = event.currentTarget.value;
          setDraft(next);
          const iso = parseIndianDate(next);
          if (!iso) return;
          if (min && iso < min) return;
          if (max && iso > max) return;
          onChange(iso);
        }}
        onBlur={() => setDraft(null)}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (event.key !== "Escape") event.stopPropagation();
        }}
      />
    </label>
  );
}

const ParentFilterPopupContext =
  createContext<RefObject<HTMLDivElement | null> | null>(null);

export function RegisterFilterMenu({
  open,
  onOpenChange,
  trigger,
  children,
  activeCount,
  onClearFilters,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactElement;
  children: ReactNode;
  activeCount: number;
  onClearFilters: () => void;
}) {
  const popupRef = useRef<HTMLDivElement | null>(null);
  return (
    <Menu.Root open={open} onOpenChange={onOpenChange}>
      <Menu.Trigger render={trigger} />
      <Menu.Portal>
        <Menu.Positioner
          align="end"
          side="bottom"
          sideOffset={4}
          collisionPadding={12}
          className="isolate z-(--z-popover)"
        >
          <Menu.Popup
            ref={popupRef}
            aria-label="Filters"
            data-slot="menu-content"
            className={cn(MENU_SURFACE_CLASS, "register-filter-menu")}
          >
            <ParentFilterPopupContext.Provider value={popupRef}>
              <RegisterFilterMenuFieldContext.Provider
                value={
                  RegisterFilterMenuField as ComponentType<RegisterFilterMenuFieldProps>
                }
              >
                <div className="ui-popup-scroll register-filter-menu-scroll">
                  {children}
                  <Menu.Separator className="ui-menu-divider" />
                  <Menu.Item
                    disabled={activeCount === 0}
                    closeOnClick={false}
                    data-destructive
                    className={cn(
                      MENU_ITEM_CLASS,
                      "register-filter-clear w-fit self-start",
                    )}
                    onClick={onClearFilters}
                  >
                    Clear filters
                  </Menu.Item>
                </div>
              </RegisterFilterMenuFieldContext.Provider>
            </ParentFilterPopupContext.Provider>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function RegisterFilterMenuField({
  label,
  value,
  options,
  onChange,
  period = false,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  period?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const parentPopup = useContext(ParentFilterPopupContext);
  const triggerRef = useRef<HTMLElement | null>(null);
  const searchable = options.length > 8;
  const selected = period
    ? registerPeriodParts(value)
      ? "Custom range"
      : options.find((option) => option.value === value)?.label
    : options.find((option) => option.value === value)?.label;
  const custom = period ? registerPeriodParts(value) : null;
  const visibleOptions = useMemo(() => {
    const search = foldSearch(query.trim());
    if (!search) return options;
    return options.filter((option) =>
      foldSearch(option.label).includes(search),
    );
  }, [options, query]);

  const submenu = (
    <Menu.SubmenuRoot
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setQuery("");
      }}
    >
      <Menu.SubmenuTrigger
        ref={triggerRef}
        label={`${label}: ${selected ?? ""}`}
        aria-label={`${label}: ${selected ?? ""}`}
        className={cn(MENU_ITEM_CLASS, "register-filter-parent")}
      >
        <span className="register-filter-parent-label">{label}</span>
        <span className="register-filter-parent-value">{selected}</span>
        <ChevronRight aria-hidden className="register-filter-parent-chevron" />
      </Menu.SubmenuTrigger>
      <Menu.Portal>
        <Menu.Positioner
          side="right"
          align="start"
          sideOffset={4}
          anchor={parentPopup}
          alignOffset={({ side }) => {
            if (side !== "left" && side !== "right") return 0;
            const parent = parentPopup?.current;
            const trigger = triggerRef.current;
            if (!parent || !trigger) return 0;
            return (
              trigger.getBoundingClientRect().top -
              parent.getBoundingClientRect().top
            );
          }}
          collisionPadding={12}
          collisionAvoidance={{
            side: "flip",
            align: "shift",
            fallbackAxisSide: "end",
          }}
          className="isolate z-(--z-popover)"
        >
          <Menu.Popup
            aria-label={label}
            data-slot="menu-content"
            className={cn(MENU_SURFACE_CLASS, "register-filter-submenu")}
          >
            {searchable && (
              <div className="register-filter-submenu-search">
                <Menu.Input
                  render={
                    <Input
                      type="search"
                      aria-label="Search options"
                      placeholder="Search options"
                      autoComplete="off"
                    />
                  }
                />
              </div>
            )}
            {searchable && (
              <Menu.Empty className="register-filter-submenu-empty">
                No matching options.
              </Menu.Empty>
            )}
            <Menu.List className="ui-popup-scroll">
              <Menu.RadioGroup
                value={value}
                onValueChange={(next) => {
                  const nextValue = next as string;
                  onChange(nextValue);
                  // A chosen option closes the side menu so the main filter
                  // box stays put for the next choice. A custom date range
                  // keeps it open while its two date fields are filled.
                  if (!(period && registerPeriodParts(nextValue)))
                    setOpen(false);
                }}
              >
                {visibleOptions.map((option) => (
                  <Menu.RadioItem
                    key={option.value}
                    value={option.value}
                    data-selected={value === option.value ? "" : undefined}
                    closeOnClick={false}
                    className={cn(MENU_ITEM_CLASS)}
                  >
                    <span className="register-filter-option-label">
                      {option.label}
                    </span>
                    <Menu.RadioItemIndicator className="register-filter-option-check">
                      <Check aria-hidden />
                    </Menu.RadioItemIndicator>
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
            </Menu.List>
            {custom && (
              <div className="register-filter-custom-dates">
                <IndianDateInput
                  label="From date"
                  value={custom.first}
                  max={custom.last || undefined}
                  onChange={(iso) =>
                    onChange(makeCustomRegisterPeriod(iso, custom.last))
                  }
                />
                <IndianDateInput
                  label="To date"
                  value={custom.last}
                  min={custom.first || undefined}
                  onChange={(iso) =>
                    onChange(makeCustomRegisterPeriod(custom.first, iso))
                  }
                />
              </div>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  );

  return searchable ? (
    <Menu.FilterProvider filter={null} value={query} onValueChange={setQuery}>
      {submenu}
    </Menu.FilterProvider>
  ) : (
    submenu
  );
}
