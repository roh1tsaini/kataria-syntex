import { useState } from "react";
import { useLocation } from "react-router-dom";
import {
  Building2,
  Calculator,
  ChevronDown,
  Plus,
  Search,
  Settings as SettingsIcon,
  X,
} from "lucide-react";

import { COMPANY_DETAILS } from "@kataria-syntex/shared/business";
import { ThreadsWordmark } from "@/ui/components/brand";
import { SECTIONS } from "@/ui/components/nav-config";
import { workTabPath } from "@/lib/work-route";
import { desktopWindow, supportsWorkTabs } from "@/lib/platform";
import { dragStyle, noDragStyle } from "@/ui/components/title-bar";
import { SidebarIcon } from "@/ui/components/icon-button";
import { Button } from "@/ui/components/ui/button";
import { routeSkeleton } from "@/ui/components/page-skeletons";
import { PhonePrimaryActionHostContext } from "@/ui/components/page-primary-action";
import { useFormFactor, useSidebarOpen } from "@/ui/hooks/use-form-factor";
import { useSkeletonPresence } from "@/ui/hooks/use-loading-delay";
import { cn } from "@/ui/lib/cn";
import {
  useDocumentShellMounted,
  useDocumentTabbed,
} from "@/ui/lib/document-tabbed";
// The boot frame paints before any lazy chunk exists, so it carries the
// stylesheets its own classes live in: the shell chunk that ships them
// otherwise loads after the first frame.
import "@/ui/components/shell-frame.css";
import "@/ui/components/shell.css";
import "@/ui/components/work-tabs.css";
import "@/ui/components/process-overview.css";

/**
 * The signed-in boot frame: the shell's real chrome (company switcher, nav
 * rows, headers, tab strip) wrapped around the loading skeleton shaped like
 * the route the URL already names. It paints from the first frame so the
 * handoff to the loaded shell never swaps a grey bar for text and never
 * shifts geometry.
 *
 * It owns no route skeleton of its own: the shapes come from
 * `page-skeletons.tsx`, which the boot path reads through `routeSkeleton`.
 *
 * Its controls are disabled placeholders inside aria-hidden chrome, so they
 * carry aria-labels alone: mounting tooltip hooks in the pre-hydration frame
 * would add boot weight for labels nobody can hover.
 */

/** The sidebar's sections with Settings stripped, exactly as the shell's
 *  navigation builds them: Settings opens from the footer, not a section. */
const NAV_SECTIONS = SECTIONS.map((section) => ({
  ...section,
  items: section.items.filter((item) => item.to !== "/settings"),
}));

/** Every address that can hold a work tab, the same list `app-shell`'s tab
 *  route check reads: the sections' items, with Settings itself excluded. */
const TAB_ROUTE_ITEMS = SECTIONS.flatMap((section) => section.items);

/** Settings is the one boot skeleton without register content (it renders
 *  list rows); every other route, including the home fallback, holds a
 *  register, receipt cards or their loading frame. */
function bootRouteHasRegister(pathname: string): boolean {
  return (pathname.replace(/\/+$/, "") || "/") !== "/settings";
}

export function ShellBootSkeleton() {
  const phone = useFormFactor();
  const sidebarOpen = useSidebarOpen();
  const [primaryActionHost, setPrimaryActionHost] =
    useState<HTMLDivElement | null>(null);
  const { pathname } = useLocation();
  // The sidebar renders the real navigation rows, with Settings stripped
  // exactly as the shell's navigation strips it.
  const navSections = NAV_SECTIONS;
  // Mirrors the shell's own top bar: Settings' wide overlay is tabbed, and
  // every other tabbed route boots with the strip.
  const tabRoute = TAB_ROUTE_ITEMS.find(
    (item) => item.to === workTabPath(pathname) && item.to !== "/settings",
  );
  const tabbed =
    !phone &&
    supportsWorkTabs() &&
    (pathname === "/settings" || Boolean(tabRoute));
  // The wide top bar appears exactly when the shell renders one: work-tab
  // layouts or the desktop window's drag strip. Wide Android keeps its sidebar
  // and has no work tabs, so its column starts at the page surface like the
  // shell's does.
  const topbar = tabbed || desktopWindow() !== null;
  // The tabbed bar raises the document's bar tokens; the boot frame claims
  // them exactly where the loaded shell will, so the handoff keeps one height.
  useDocumentTabbed(tabbed);
  // The boot frame mounts `.app-shell-root` too, so it claims the same
  // document flag and the swap to the loaded shell never drops it.
  useDocumentShellMounted();
  // The tab the strip shows while the page boots: the route's own item, or
  // the Settings entry itself while the settings window boots.
  const bootTab =
    tabRoute ??
    (pathname === "/settings"
      ? { to: "/settings", label: "Settings", icon: SettingsIcon }
      : undefined);
  useSkeletonPresence(true);

  return (
    <PhonePrimaryActionHostContext.Provider
      value={phone ? primaryActionHost : null}
    >
      <div
        role="status"
        aria-label="Loading app…"
        data-sidebar={sidebarOpen ? "open" : "closed"}
        className="app-shell-root"
      >
        <div className="shell-body">
          <aside className="shell-sidebar" aria-hidden>
            {/* Phone never mounts the wide sidebar's panel, exactly as the
             * shell does: the drawer owns phone navigation, so the boot
             * phone DOM holds no desktop bars. */}
            {!phone && (
              <div className="shell-sidebar-panel">
                {/* Mirrors the loaded shell: the wordmark, search icon and
                 * toggle sit on the outer `--sidebar` frame and never move; the
                 * panel below them narrows to the icon rail when the sidebar
                 * closes. */}
                <div className="shell-sidebar-top">
                  <div className="shell-brand-row" style={dragStyle}>
                    <div className="shell-brand-wordmark">
                      <ThreadsWordmark />
                    </div>
                  </div>
                  <div className="shell-sidebar-actions" style={noDragStyle}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      shape="control"
                      className="shell-search-trigger"
                      aria-label="Search"
                      disabled
                    >
                      <Search aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      shape="control"
                      className="shell-sidebar-toggle"
                      aria-label={
                        sidebarOpen ? "Close sidebar" : "Open sidebar"
                      }
                      disabled
                    >
                      <SidebarIcon open={sidebarOpen} />
                    </Button>
                  </div>
                </div>
                <div className="shell-sidebar-content">
                  <div className="shell-company-row">
                    <div className="shell-company-control" style={noDragStyle}>
                      {sidebarOpen ? (
                        <Button
                          type="button"
                          variant="ghost"
                          shape="control"
                          aria-label={`Company: ${COMPANY_DETAILS.name}`}
                          className="company-switcher company-switcher-sidebar"
                          disabled
                        >
                          <span className="company-switcher-mark" aria-hidden>
                            <Building2 />
                          </span>
                          <span className="company-switcher-text">
                            <span className="company-switcher-label">
                              {COMPANY_DETAILS.name}
                            </span>
                          </span>
                          <ChevronDown
                            className="company-switcher-chevron"
                            aria-hidden
                          />
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          shape="control"
                          aria-label={`Company: ${COMPANY_DETAILS.name}`}
                          className="company-switcher company-switcher-rail"
                          disabled
                        >
                          <span className="company-switcher-mark" aria-hidden>
                            <Building2 />
                          </span>
                        </Button>
                      )}
                    </div>
                  </div>
                  <nav
                    aria-label="Main navigation"
                    className="shell-navigation"
                  >
                    {navSections.map((section) => (
                      <div key={section.title} className="shell-nav-section">
                        <p className="shell-section-label">{section.title}</p>
                        <div className="shell-nav-list">
                          {section.items.map((item) => {
                            const active = item.end
                              ? pathname === item.to
                              : pathname === item.to ||
                                pathname.startsWith(`${item.to}/`);
                            return (
                              <span
                                key={item.to}
                                className={cn(
                                  "shell-nav-link",
                                  active && "shell-nav-link-active",
                                )}
                                aria-current={active ? "page" : undefined}
                              >
                                <item.icon aria-hidden />
                                <span>{item.label}</span>
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </nav>
                  <div className="shell-sidebar-footer">
                    <span className="shell-nav-link">
                      <Calculator aria-hidden />
                      <span>Calculator</span>
                    </span>
                    <span className="shell-nav-link">
                      <SettingsIcon aria-hidden />
                      <span>Settings</span>
                    </span>
                  </div>
                </div>
              </div>
            )}
          </aside>
          <div
            className="app-shell-col"
            data-topbar={!phone && topbar ? "true" : undefined}
            data-register={
              phone && bootRouteHasRegister(pathname) ? "true" : undefined
            }
          >
            {phone ? (
              <>
                <header className="mobile-shell-header" aria-hidden>
                  <div className="mobile-header-controls">
                    <Button
                      variant="outline"
                      size="icon"
                      shape="circle"
                      className="mobile-shell-circle"
                      aria-label="Open navigation"
                      disabled
                    >
                      <SidebarIcon />
                    </Button>
                    {/* The title slot the loaded header fills once the heading
                      scrolls away. */}
                    <span aria-hidden="true" />
                    {/* The loaded header's top-right Calculator circle, disabled
                      until the live shell takes over, so the three-column row
                      paints at its final width from the first frame. */}
                    <Button
                      variant="outline"
                      size="icon"
                      shape="circle"
                      className="mobile-shell-circle"
                      aria-label="Calculator"
                      disabled
                    >
                      <Calculator aria-hidden />
                    </Button>
                  </div>
                </header>
                {/* The bottom-left search circle holds its place from the first
                  frame, so boot and the loaded shell share one bottom edge. */}
                <div className="mobile-search-host" aria-hidden>
                  <Button
                    variant="outline"
                    size="icon"
                    shape="circle"
                    className="mobile-shell-circle mobile-search-circle"
                    aria-label="Search"
                    disabled
                  >
                    <Search aria-hidden />
                  </Button>
                </div>
              </>
            ) : topbar ? (
              <header
                className={
                  tabbed ? "shell-topbar shell-topbar-tabbed" : "shell-topbar"
                }
                aria-hidden
                // The shell hides the global drag strip; its bars stay draggable.
                style={dragStyle}
              >
                {tabbed && bootTab && (
                  <div className="work-tabs">
                    <div className="work-tab-list">
                      <div className="work-tab-slot" data-active-slot="true">
                        <div className="work-tab" data-active="true">
                          <div className="work-tab-select">
                            <bootTab.icon aria-hidden="true" />
                            <span>{bootTab.label}</span>
                          </div>
                          <span className="work-tab-close" aria-hidden="true">
                            <X aria-hidden="true" />
                          </span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="work-tab-add"
                      aria-label="New work tab"
                      disabled
                    >
                      <Plus aria-hidden="true" />
                    </button>
                  </div>
                )}
              </header>
            ) : null}
            <div className="shell-scroll">
              {/* The loaded tabbed shell zeroes `.shell-main`'s own padding
               * and moves it onto the tab page (page top gap, gutter inline),
               * so the boot frame wears the same pair and the wide page holds
               * its boxes through the handoff. */}
              <main
                id="main-content"
                tabIndex={-1}
                className={cn("shell-main", tabbed && "shell-main-tabbed")}
              >
                <div
                  className={cn("shell-page-stage", tabbed && "shell-tab-page")}
                  aria-hidden
                >
                  {/* A pathname outside the shell route set falls back to the
                    home skeleton, exactly as the boot frame always has. */}
                  {routeSkeleton(pathname) ?? routeSkeleton("/")}
                </div>
              </main>
            </div>
          </div>
          <div
            ref={setPrimaryActionHost}
            className="mobile-primary-action-host"
            aria-hidden
          />
        </div>
      </div>
    </PhonePrimaryActionHostContext.Provider>
  );
}
