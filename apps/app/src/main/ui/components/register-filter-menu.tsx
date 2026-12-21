import {
  createContext,
  useContext,
  useMemo,
  useRef,
  useState,
  useId,
  type ReactElement,
  type ReactNode,
  type RefObject,
  type KeyboardEvent,
} from "react";
import { Menu } from "@base-ui/react/menu";
import { Check, ChevronRight } from "lucide-react";
import { foldSearch } from "@kataria-syntex/shared/format";
import {
  makeCustomRegisterPeriod,
  registerPeriodParts,
} from "@kataria-syntex/app-core/registers";

import { Input } from "@/ui/components/ui/input";
import { cn } from "@/ui/lib/cn";

const MENU_SURFACE_CLASS =
  "ui-menu isolate z-(--z-popover) flex max-h-(--available-height) origin-(--transform-origin) flex-col overflow-hidden rounded-(--radius-surface) border border-border bg-popover p-(--menu-padding) text-popover-foreground outline-none";

const MENU_ITEM_CLASS =
  "register-filter-option ui-menu-item flex min-h-(--row-h-menu) w-full cursor-default items-center gap-3 rounded-(--radius-menu-item) px-3 py-2 text-(length:--text-body) outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-45 data-highlighted:bg-accent data-highlighted:text-accent-foreground";

const ParentFilterPopupContext =
  createContext<RefObject<HTMLDivElement | null> | null>(null);

export function RegisterFilterMenu({
  trigger,
  children,
  activeCount,
  onClearFilters,
}: {
  trigger: ReactElement;
  children: ReactNode;
  activeCount: number;
  onClearFilters: () => void;
}) {
  const popupRef = useRef<HTMLDivElement | null>(null);
  return (
    <>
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
              <div className="ui-popup-scroll register-filter-menu-scroll">
                {children}
                <Menu.Separator className="register-filter-menu-divider" />
                <Menu.Item
                  disabled={activeCount === 0}
                  className={cn(MENU_ITEM_CLASS, "register-filter-clear")}
                  onClick={onClearFilters}
                >
                  Clear filters
                </Menu.Item>
              </div>
            </ParentFilterPopupContext.Provider>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </>
  );
}

export function RegisterFilterMenuField<Value extends string>({
  label,
  value,
  options,
  onChange,
  period = false,
}: {
  label: string;
  value: Value;
  options: readonly { value: Value; label: string }[];
  onChange: (value: Value) => void;
  period?: boolean;
}) {
  const [query, setQuery] = useState("");
  const rangeId = useId();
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
      onOpenChange={(open) => {
        if (!open) setQuery("");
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
                onValueChange={(next) => onChange(next as Value)}
              >
                {visibleOptions.map((option) => {
                  const customOption =
                    period && registerPeriodParts(option.value) !== null;
                  return (
                    <Menu.RadioItem
                      key={option.value}
                      value={option.value}
                      data-selected={value === option.value ? "" : undefined}
                      closeOnClick={!customOption}
                      className={cn(MENU_ITEM_CLASS)}
                    >
                      <span className="register-filter-option-label">
                        {option.label}
                      </span>
                      <Menu.RadioItemIndicator className="register-filter-option-check">
                        <Check aria-hidden />
                      </Menu.RadioItemIndicator>
                    </Menu.RadioItem>
                  );
                })}
              </Menu.RadioGroup>
            </Menu.List>
            {custom && (
              <div className="register-filter-custom-dates">
                <label htmlFor={`${rangeId}-from`}>
                  <span>From date</span>
                  <Input
                    id={`${rangeId}-from`}
                    type="date"
                    aria-label="From date"
                    value={custom.first}
                    max={custom.last || undefined}
                    onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                      if (event.key !== "Escape") event.stopPropagation();
                    }}
                    onChange={(event) =>
                      onChange(
                        makeCustomRegisterPeriod(
                          event.currentTarget.value,
                          custom.last,
                        ) as Value,
                      )
                    }
                  />
                </label>
                <label htmlFor={`${rangeId}-to`}>
                  <span>To date</span>
                  <Input
                    id={`${rangeId}-to`}
                    type="date"
                    aria-label="To date"
                    value={custom.last}
                    min={custom.first || undefined}
                    onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                      if (event.key !== "Escape") event.stopPropagation();
                    }}
                    onChange={(event) =>
                      onChange(
                        makeCustomRegisterPeriod(
                          custom.first,
                          event.currentTarget.value,
                        ) as Value,
                      )
                    }
                  />
                </label>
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
