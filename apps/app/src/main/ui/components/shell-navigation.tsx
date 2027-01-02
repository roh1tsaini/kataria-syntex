import { memo, Suspense, useMemo } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { USER_ROLE_LABELS } from "@kataria-syntex/shared/access";
import { lazyRoute } from "@/lib/lazy-route";
import {
  WHATSAPP_TAB_PATH,
  isWhatsAppTab,
  useWorkTabs,
} from "@/store/work-tabs";
import {
  cancelRouteDataPrefetch,
  prefetchRoute,
  prefetchRouteDataSoon,
} from "@/ui/App";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { sectionsFor, type NavItem } from "@/ui/components/nav-config";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";
import { hasOpenWorkDialog } from "@/ui/lib/overlay-registry";
import { blockTabNavigation, blockWorkNavigation } from "@/ui/lib/save-guard";
import { tabHasUnsavedWork } from "@/ui/lib/tab-work-state";
import { WhatsAppIcon } from "./whatsapp-host";

const NavItemLink = memo(function NavItemLink({
  item,
  phone,
  collapsed = false,
  circle = false,
  onNavigate,
}: {
  item: NavItem;
  phone: boolean;
  /** True on the collapsed wide icon rail, where rows show tooltips. */
  collapsed?: boolean;
  /** True in the phone drawer footer, where the link is a floating circle. */
  circle?: boolean;
  onNavigate?: () => void;
}) {
  const tooltip = useTooltip(collapsed ? item.label : undefined, {
    placement: "right",
  });
  const navigate = useNavigate();
  const { confirm, dialog } = useConfirm();
  return (
    <>
      <NavLink
        {...tooltip}
        to={item.to}
        end={item.end}
        aria-label={circle ? item.label : undefined}
        className={({ isActive }) =>
          circle
            ? cn(
                "mobile-shell-circle mobile-drawer-settings",
                isActive && "mobile-drawer-settings-active",
              )
            : cn("shell-nav-link", isActive && "shell-nav-link-active")
        }
        onPointerEnter={(event) => {
          prefetchRoute(item.to);
          prefetchRouteDataSoon(item.to);
          tooltip.onPointerEnter(event);
        }}
        onPointerLeave={() => {
          cancelRouteDataPrefetch(item.to);
          tooltip.onPointerLeave();
        }}
        onFocus={(event) => {
          prefetchRoute(item.to);
          prefetchRouteDataSoon(item.to);
          tooltip.onFocus(event);
        }}
        onBlur={() => {
          cancelRouteDataPrefetch(item.to);
          tooltip.onBlur();
        }}
        onClick={(event) => {
          // With tabs, this link changes only the tab in front, so only unsaved
          // work in that one is asked about. Settings opens over the tabs.
          const tabId = phone ? null : useWorkTabs.getState().activeId;
          const opensOver = tabId !== null && item.to === "/settings";
          if (
            tabId === null
              ? blockWorkNavigation() || (!phone && hasOpenWorkDialog())
              : blockTabNavigation() || hasOpenWorkDialog()
          ) {
            event.preventDefault();
            return;
          }
          // A link opened in another browser tab leaves this page alone.
          const inPlace =
            event.button === 0 &&
            !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
          if (tabId && inPlace && !opensOver && tabHasUnsavedWork(tabId)) {
            event.preventDefault();
            void confirm({
              title: "Discard unsaved changes?",
              description: "They will be lost.",
              confirmLabel: "Discard",
              destructive: true,
            }).then((discard) => {
              if (!discard || useWorkTabs.getState().activeId !== tabId) return;
              navigate(item.to);
              onNavigate?.();
            });
            return;
          }
          onNavigate?.();
        }}
      >
        <item.icon aria-hidden />
        {!circle && <span>{item.label}</span>}
      </NavLink>
      {dialog}
    </>
  );
});

/** Desktop wide sidebar: opens or selects the single WhatsApp work tab. */
const WhatsAppNavLink = memo(function WhatsAppNavLink({
  collapsed = false,
  onNavigate,
}: {
  /** True on the collapsed wide icon rail, where rows show tooltips. */
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const tooltip = useTooltip(collapsed ? "WhatsApp" : undefined, {
    placement: "right",
  });
  const active = useWorkTabs((state) => {
    const tab = state.tabs.find((item) => item.id === state.activeId);
    return tab ? isWhatsAppTab(tab) : false;
  });
  return (
    <NavLink
      {...tooltip}
      to={WHATSAPP_TAB_PATH}
      className={cn("shell-nav-link", active && "shell-nav-link-active")}
      onClick={(event) => {
        if (blockTabNavigation() || hasOpenWorkDialog()) {
          event.preventDefault();
          return;
        }
        useWorkTabs.getState().openWhatsApp();
        onNavigate?.();
      }}
    >
      <WhatsAppIcon aria-hidden />
      <span>WhatsApp</span>
    </NavLink>
  );
});

export const RouteLinks = memo(function RouteLinks({
  routes,
  onNavigate,
  collapsed = false,
  circle = false,
}: {
  routes: NavItem[];
  onNavigate?: () => void;
  /** True on the collapsed wide icon rail, where rows show tooltips. */
  collapsed?: boolean;
  /** True in the phone drawer footer, where links render as floating circles. */
  circle?: boolean;
}) {
  const phone = useFormFactor();
  return routes.map((item) => (
    <NavItemLink
      key={item.to}
      item={item}
      phone={phone}
      collapsed={collapsed}
      circle={circle}
      onNavigate={onNavigate}
    />
  ));
});

/**
 * The update button brings the updates store with it, which loads after the
 * first paint, so its place stays empty until both are here.
 */
const UpdateButton = lazyRoute(() =>
  import("@/ui/components/update-button").then((module) => ({
    default: module.UpdateButton,
  })),
);
export function UpdateSlot({ collapsed }: { collapsed: boolean }) {
  return (
    <LazyLoadBoundary fallback={null}>
      <Suspense fallback={null}>
        <UpdateButton collapsed={collapsed} />
      </Suspense>
    </LazyLoadBoundary>
  );
}

/** Who is signed in, under the company name in the phone menu. */
export function DrawerAccount() {
  const name = useAuth((state) => state.user?.name);
  const role = useAuth((state) => state.user?.role);
  if (!name || !role) return null;
  return (
    <span className="company-switcher-note">
      {name} · {USER_ROLE_LABELS[role]}
    </span>
  );
}

export const Navigation = memo(function Navigation({
  onNavigate,
  id,
  collapsed = false,
  whatsapp = false,
  downloads = false,
}: {
  onNavigate?: () => void;
  id: string;
  /** True on the collapsed wide icon rail, where rows show tooltips. */
  collapsed?: boolean;
  /** Desktop wide sidebar: offer the WhatsApp work tab in the menu. */
  whatsapp?: boolean;
  /** Wide plain-browser sidebar: offer Download app at the end of Manage. */
  downloads?: boolean;
}) {
  const user = useAuth((state) => state.user);
  const sections = useMemo(
    () => sectionsFor(user, { downloads }),
    [user, downloads],
  );
  return (
    <nav id={id} aria-label="Main navigation" className="shell-navigation">
      {sections.map((section, index) => (
        <div key={section.title} className="shell-nav-section">
          <p className="shell-section-label">{section.title}</p>
          <div className="shell-nav-list">
            <RouteLinks
              routes={section.items}
              onNavigate={onNavigate}
              collapsed={collapsed}
            />
            {whatsapp && index === 0 && (
              <WhatsAppNavLink collapsed={collapsed} onNavigate={onNavigate} />
            )}
          </div>
        </div>
      ))}
    </nav>
  );
});
