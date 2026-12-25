import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Menu } from "@base-ui/react/menu";
import { Ellipsis } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { FieldActionSheet } from "@/ui/components/ui/action-sheet";
import { useDeferredOpen } from "@/ui/hooks/use-deferred-open";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import type { RegisterAction } from "@/ui/components/register-card";

/** One action inside the wide three-dot menu. */
function RegisterMenuAction({ action }: { action: RegisterAction }) {
  const Icon = action.icon;
  const tooltip = useTooltip(action.title ?? null);
  return (
    <Menu.Item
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
    </Menu.Item>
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
  const [open, setOpen] = useState(defaultOpen);
  const [sheetMounted, setSheetMounted] = useState(defaultOpen);
  const pendingOpen = useRef(false);
  // The lazy chunk mounts this menu already open; the wide menu takes the
  // same closed frame the phone sheet gets from Dialog so its enter runs.
  const menuOpen = useDeferredOpen(!phone && open);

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
      onClick={(event) => {
        // The row behind the trigger opens the record on click; the menu
        // never does. Base UI composes its own trigger handler with this one.
        event.stopPropagation();
        if (phone) openPhoneSheet();
      }}
    >
      <Ellipsis aria-hidden />
    </Button>
  );

  /**
   * A hairline lands before a destructive action that follows a
   * non-destructive one, so Delete or Turn off link never sits flush against
   * the safe action above it.
   */
  const dividerBefore = (index: number) =>
    index > 0 &&
    Boolean(actions[index].destructive) &&
    !actions[index - 1].destructive;

  const renderMenuItems = () =>
    actions.map((action, index) => {
      return (
        <Fragment key={action.label}>
          {dividerBefore(index) && (
            <Menu.Separator className="register-menu-divider" />
          )}
          <RegisterMenuAction action={action} />
        </Fragment>
      );
    });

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
  return (
    <Menu.Root open={menuOpen} onOpenChange={setOpen}>
      <Menu.Trigger render={trigger} />
      <Menu.Portal>
        <Menu.Positioner
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="isolate z-(--z-popover)"
        >
          <Menu.Popup
            aria-label={label}
            data-slot="menu-content"
            className="register-menu-popover z-(--z-popover)"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="register-menu">{renderMenuItems()}</div>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
