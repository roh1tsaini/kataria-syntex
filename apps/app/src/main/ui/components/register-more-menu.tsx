import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { Link } from "react-router-dom";
import { Ellipsis } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { FieldActionSheet } from "@/ui/components/ui/action-sheet";
import { LazyOverlayError } from "@/ui/components/ui/lazy-overlay-error";
import { useDeferredOpen } from "@/ui/hooks/use-deferred-open";
import { phoneLayoutNow, useFormFactor } from "@/ui/hooks/use-form-factor";
import {
  loadBaseUiMenu,
  useBaseUiMenu,
  type BaseUiMenuModule,
} from "@/ui/lib/lazy-menu";
import type { RegisterAction } from "@/ui/components/register-card";

// The wide menu chunk warms on hover/focus of the row trigger on wide layouts
// only; a phone never requests it because its branch renders the action sheet.
if (typeof window !== "undefined" && !phoneLayoutNow()) {
  void loadBaseUiMenu().catch(() => {});
}

/** One action inside the wide three-dot menu. */
function RegisterMenuAction({
  menu,
  action,
}: {
  menu: BaseUiMenuModule["Menu"];
  action: RegisterAction;
}) {
  const Icon = action.icon;
  const tooltip = useTooltip(action.title ?? null);
  return (
    <menu.Item
      disabled={action.disabled}
      className="register-menu-item ui-menu-item"
      data-destructive={action.destructive || undefined}
      aria-label={action.name}
      {...tooltip}
      {...(action.href ? { render: <Link to={action.href} /> } : {})}
      onClick={() => action.onSelect?.()}
    >
      {Icon && <Icon aria-hidden />}
      <span>{action.label}</span>
    </menu.Item>
  );
}

/** One action inside the phone action sheet; choosing it closes the sheet. */
function RegisterSheetAction({
  action,
  onDone,
}: {
  action: RegisterAction;
  onDone: () => void;
}) {
  const Icon = action.icon;
  const tooltip = useTooltip(action.title ?? null);
  return (
    <Button
      {...(action.href
        ? { render: <Link to={action.href} /> }
        : { type: "button" as const })}
      variant={action.destructive ? "destructive-outline" : "outline"}
      disabled={action.disabled}
      aria-label={action.name}
      {...tooltip}
      onClick={() => {
        if (action.disabled) return;
        onDone();
        action.onSelect?.();
      }}
    >
      {Icon && <Icon aria-hidden />}
      {action.label}
    </Button>
  );
}

/**
 * The wide anchored menu. It mounts only after the Menu chunk lands, so the
 * `useDeferredOpen` closed frame runs on mount and Base UI still plays the
 * enter transition for a menu opened by the first trigger press.
 */
function WideRegisterMenu({
  menu,
  open,
  onOpenChange,
  label,
  actions,
  trigger,
}: {
  menu: BaseUiMenuModule["Menu"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  actions: readonly RegisterAction[];
  trigger: ReactElement;
}) {
  const menuOpen = useDeferredOpen(open);
  const dividerBefore = (index: number) =>
    index > 0 &&
    Boolean(actions[index].destructive) &&
    !actions[index - 1].destructive;
  return (
    <menu.Root open={menuOpen} onOpenChange={onOpenChange}>
      <menu.Trigger render={trigger} />
      <menu.Portal>
        <menu.Positioner
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="isolate z-(--z-popover)"
        >
          <menu.Popup
            aria-label={label}
            data-slot="menu-content"
            className="register-menu-popover z-(--z-popover)"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="register-menu">
              {actions.map((action, index) => (
                <Fragment key={action.label}>
                  {dividerBefore(index) && (
                    <menu.Separator className="register-menu-divider" />
                  )}
                  <RegisterMenuAction menu={menu} action={action} />
                </Fragment>
              ))}
            </div>
          </menu.Popup>
        </menu.Positioner>
      </menu.Portal>
    </menu.Root>
  );
}

/**
 * The single three-dot menu behind a record's actions. Wide viewports open an
 * anchored Base UI menu, the same menu family `MoreMenu` uses, so arrow keys,
 * Enter, Escape and Tab all behave the way every other app menu does; phones
 * open the field action sheet. Clicking the trigger or an item never reaches
 * the parent row: both stop propagation, and the wide popup is portalled
 * outside the row entirely.
 */
export function RegisterMoreMenu({
  record,
  actions,
  defaultOpen = false,
}: {
  record: string;
  actions: readonly RegisterAction[];
  /** Opens on mount when the lazy chunk lands from the first trigger press. */
  defaultOpen?: boolean;
}) {
  const phone = useFormFactor();
  const {
    module: menuModule,
    failed: menuFailed,
    load: loadMenu,
  } = useBaseUiMenu(!phone);
  const [open, setOpen] = useState(defaultOpen);
  const [sheetMounted, setSheetMounted] = useState(defaultOpen);
  const pendingOpen = useRef(false);

  // Mount the phone action sheet only after the first tap, then flip `open`
  // synchronously before paint so Base UI still runs its `[data-starting-style]`
  // entrance animation; `onOpenChangeComplete(false)` unmounts it after exit.
  useLayoutEffect(() => {
    if (!phone) {
      pendingOpen.current = false;
      setSheetMounted(false);
      return;
    }
    if (!sheetMounted || !pendingOpen.current) return;
    pendingOpen.current = false;
    setOpen(true);
  }, [phone, sheetMounted]);

  const openPhoneSheet = () => {
    if (sheetMounted) {
      setOpen(true);
    } else {
      pendingOpen.current = true;
      setSheetMounted(true);
    }
  };

  const label = `More actions for ${record}`;
  // The wide menu trigger supplies its own menu semantics through
  // Menu.Trigger; only the phone sheet, a dialog, states its own here.
  const trigger = (
    <Button
      type="button"
      variant="outline"
      size="icon"
      shape="circle"
      className="register-more-button"
      aria-label={label}
      {...(phone
        ? { "aria-haspopup": "dialog" as const, "aria-expanded": open }
        : {})}
      onPointerEnter={() => {
        if (!phone) loadMenu();
      }}
      onFocus={() => {
        if (!phone) loadMenu();
      }}
      onClick={(event) => {
        // The row behind the trigger opens the record on click; the menu
        // never does. Base UI composes its own trigger handler with this one.
        event.stopPropagation();
        if (phone) openPhoneSheet();
        else if (!menuModule) {
          loadMenu();
          setOpen(true);
        }
      }}
    >
      <Ellipsis aria-hidden />
    </Button>
  );

  const renderSheetItems = () => (
    <div className="action-sheet-options" role="group" aria-label={record}>
      {actions.map((action) => (
        <RegisterSheetAction
          key={action.label}
          action={action}
          onDone={() => setOpen(false)}
        />
      ))}
    </div>
  );

  if (phone)
    return (
      <>
        {trigger}
        {sheetMounted && (
          <FieldActionSheet
            open={open}
            onOpenChange={setOpen}
            onOpenChangeComplete={(next) => {
              if (!next && !pendingOpen.current) setSheetMounted(false);
            }}
            title={record}
          >
            {renderSheetItems()}
          </FieldActionSheet>
        )}
      </>
    );
  if (!menuModule)
    return (
      <>
        {trigger}
        {menuFailed && open && (
          <LazyOverlayError
            open={open}
            onOpenChange={setOpen}
            title={label}
            onRetry={loadMenu}
          />
        )}
      </>
    );
  return (
    <WideRegisterMenu
      menu={menuModule.Menu}
      open={open}
      onOpenChange={setOpen}
      label={label}
      actions={actions}
      trigger={trigger}
    />
  );
}
