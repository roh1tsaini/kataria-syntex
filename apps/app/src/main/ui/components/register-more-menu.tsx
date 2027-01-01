import { Fragment, useEffect, useMemo, useState, type RefObject } from "react";
import { Link } from "react-router-dom";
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
import type { MenuPoint, RegisterAction } from "@/ui/components/register-card";

// The wide menu chunk warms when this overlay chunk is preloaded on wide
// layouts only; a phone never requests it because its branch renders the sheet.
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
 * The wide anchored menu. Anchored to the always-mounted trigger in
 * `register-card.tsx` so opening never remounts or drops focus from it.
 */
function WideRegisterMenu({
  menu,
  open,
  onOpenChange,
  label,
  actions,
  anchorRef,
  point,
  triggerId,
}: {
  menu: BaseUiMenuModule["Menu"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  actions: readonly RegisterAction[];
  anchorRef: RefObject<HTMLButtonElement | null>;
  point: MenuPoint | null;
  triggerId: string;
}) {
  const menuOpen = useDeferredOpen(open);
  const pointAnchor = useMemo(
    () =>
      point && {
        getBoundingClientRect: () => new DOMRect(point.x, point.y, 0, 0),
      },
    [point],
  );
  const dividerBefore = (index: number) =>
    index > 0 &&
    Boolean(actions[index].destructive) &&
    !actions[index - 1].destructive;
  return (
    <menu.Root
      open={menuOpen}
      onOpenChange={(next, details) => {
        if (
          !next &&
          details.reason === "outside-press" &&
          details.event.target instanceof Node &&
          anchorRef.current?.contains(details.event.target)
        ) {
          return;
        }
        onOpenChange(next);
      }}
      triggerId={triggerId}
    >
      <menu.Portal>
        <menu.Positioner
          anchor={pointAnchor ?? anchorRef}
          side="bottom"
          align={point ? "start" : "end"}
          sideOffset={point ? 0 : 6}
          collisionPadding={12}
          className="isolate z-(--z-popover)"
        >
          <menu.Popup
            aria-label={label}
            data-slot="menu-content"
            className="register-menu-popover z-(--z-popover)"
            finalFocus={anchorRef}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="register-menu">
              {actions.map((action, index) => (
                <Fragment key={action.label}>
                  {dividerBefore(index) && (
                    <menu.Separator className="ui-menu-divider" />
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
 * The overlay half behind a record's three-dot menu. Wide viewports open an
 * anchored Base UI menu; phones open the field action sheet. The trigger lives
 * outside this lazy chunk so it never remounts when the chunk lands.
 */
export function RegisterMoreMenu({
  record,
  actions,
  open,
  onOpenChange,
  anchorRef,
  point,
  triggerId,
}: {
  record: string;
  actions: readonly RegisterAction[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLButtonElement | null>;
  /** Where a right-click asked for the menu, instead of at the button. */
  point: MenuPoint | null;
  triggerId: string;
}) {
  const phone = useFormFactor();
  const {
    module: menuModule,
    failed: menuFailed,
    load: loadMenu,
  } = useBaseUiMenu(!phone);
  const [sheetMounted, setSheetMounted] = useState(open);

  useEffect(() => {
    if (!phone) {
      setSheetMounted(false);
      return;
    }
    if (open) setSheetMounted(true);
  }, [phone, open]);

  const label = `More actions for ${record}`;
  const renderSheetItems = () => (
    <div className="action-sheet-options" role="group" aria-label={record}>
      {actions.map((action) => (
        <RegisterSheetAction
          key={action.label}
          action={action}
          onDone={() => onOpenChange(false)}
        />
      ))}
    </div>
  );

  if (phone) {
    if (!sheetMounted) return null;
    return (
      <FieldActionSheet
        open={open}
        onOpenChange={onOpenChange}
        onOpenChangeComplete={(next) => {
          if (!next) setSheetMounted(false);
        }}
        title={record}
        returnFocusRef={anchorRef}
      >
        {renderSheetItems()}
      </FieldActionSheet>
    );
  }
  if (!menuModule) {
    return menuFailed && open ? (
      <LazyOverlayError
        open={open}
        onOpenChange={onOpenChange}
        title={label}
        onRetry={loadMenu}
      />
    ) : null;
  }
  return (
    <WideRegisterMenu
      menu={menuModule.Menu}
      open={open}
      onOpenChange={onOpenChange}
      label={label}
      actions={actions}
      anchorRef={anchorRef}
      point={point}
      triggerId={triggerId}
    />
  );
}
