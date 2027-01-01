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
} from "react";
import { Menu } from "@base-ui/react/menu";
import { Check, ChevronRight } from "lucide-react";
import { foldSearch } from "@kataria-syntex/shared/format";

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
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const parentPopup = useContext(ParentFilterPopupContext);
  const triggerRef = useRef<HTMLElement | null>(null);
  const searchable = options.length > 8;
  const selected = options.find((option) => option.value === value)?.label;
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
                  onChange(next as string);
                  // A chosen option closes the side menu so the main filter
                  // box stays put for the next choice.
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
